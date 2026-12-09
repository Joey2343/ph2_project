<script setup>
/**
 * RoomsPage — เมนู 6: จองห้องประชุม
 *
 * Phase 5: เขียนใหม่เป็น Vue component
 * (เดิมเป็น src/views/RoomsView.js แบบ UI.h() — 539 บรรทัด)
 *
 * ฟีเจอร์เท่าเดิมทุกอย่าง:
 *   - 2 แท็บ: การจองห้องประชุม / รายการห้องประชุม
 *   - มุมมองตาราง + ปฏิทินรายเดือน (สลับได้) + ปี พ.ศ. + ดาวน์โหลด Excel
 *   - อนุมัติ 2 ขั้น: ขั้นต้นอนุมัติตรง · ขั้นสุดท้ายต้องยืนยันอีกครั้ง
 *   - ตรวจช่วงเวลาชนกันก่อนส่งคำขอจอง (ปิดปุ่มส่งเมื่อชน)
 *   - admin: เพิ่ม/แก้/ลบห้อง + กำหนดผู้อนุมัติ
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

/* ---------- สิทธิ์อนุมัติ ---------- */
const LEVEL_NAMES = { 1: 'อนุมัติขั้นต้น', 2: 'อนุมัติขั้นสุดท้าย' };
const myLevels = ref([]);

const canApproveLevel = (level) => myLevels.value.includes(level);
const canDecideRoom = computed(() => Auth.isAdmin() || myLevels.value.length > 0);

/* ---------- ข้อมูลหลัก ---------- */
const tab = ref('bookings'); // 'bookings' | 'list'
const rooms = ref([]);
const roomsLoading = ref(true);

async function loadRooms() {
  try {
    const data = await api.get('/rooms');
    rooms.value = data.rooms || [];
  } catch (e) {
    /* ignore */
  } finally {
    roomsLoading.value = false;
  }
}

onMounted(async () => {
  myLevels.value = Auth.isAdmin() ? [1, 2, 3] : [];
  try {
    const me = await api.get('/room/approvers/me');
    myLevels.value = (me.levels || []).map(Number);
  } catch (e) {
    /* ignore */
  }
  await loadRooms();
  // ต้องโหลดรายการจองตอนเปิดหน้า
  // watch ข้างล่างดูแลตอน "เปลี่ยน" ค่าเท่านั้น จึงไม่ยิงตอน mount (tab เริ่มต้นเป็น 'bookings' อยู่แล้ว)
  // เคยลืมบรรทัดนี้ → หน้าค้างที่ "กำลังโหลดข้อมูล..." ตลอด ไม่มีทางหายเอง
  if (tab.value === 'bookings') await loadLatestBookings();
});

/* ---------- แท็บ: การจอง ---------- */
const curYear = new Date().getFullYear() + 543;
const yearFilter = ref(String(curYear));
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

/* ---------- ตัวกรองห้องประชุม (ผู้ใช้สั่ง 30 พ.ย. 2569) ---------- */
const roomFilter = ref('');
const filteredBookings = computed(() =>
  roomFilter.value
    ? bookings.value.filter((b) => Number(b.room_id) === Number(roomFilter.value))
    : bookings.value,
);

/*
 * แบ่งหน้า: หน้าละ 25 รายการ
 *   backend ส่งมาเรียงใหม่ → เก่า (ORDER BY created_at DESC, id DESC) → หน้า 1 = ล่าสุด
 *   เปลี่ยนปี/แท็บ → กลับไปหน้า 1
 */
const PER_PAGE = 25;
const page = ref(1);
const pageCount = computed(() => Math.max(1, Math.ceil(filteredBookings.value.length / PER_PAGE)));
const curPage = computed(() => Math.min(page.value, pageCount.value));
const pagedBookings = computed(() => {
  const start = (curPage.value - 1) * PER_PAGE;
  // แสดงจากล่างขึ้นบน: เลขรายการมาก (ใหม่กว่า) อยู่บนสุดของหน้านั้น
  return filteredBookings.value.slice(start, start + PER_PAGE).reverse();
});

/** โหลดแล้วไปหน้าสุดท้าย (รายการล่าสุด) — ใช้ตอนเปิดหน้า/เปลี่ยนปี/แท็บ */
async function loadLatestBookings() {
  await loadBookings();
  page.value = pageCount.value;
}

async function loadBookings() {
  bookingsLoading.value = true;
  bookingsError.value = '';
  try {
    const url = yearFilter.value ? '/room-bookings?year=' + yearFilter.value : '/room-bookings';
    const data = await api.get(url);
    // เรียงจากเก่า → ใหม่ (backend ส่งมาใหม่ → เก่า) → หน้า 1 = รายการแรก
    bookings.value = (data.bookings || []).slice().reverse();
  } catch (e) {
    bookingsError.value = e.message;
    bookings.value = [];
  } finally {
    bookingsLoading.value = false;
  }
}

watch([tab, yearFilter], async (v) => {
  // เปลี่ยนปี/แท็บ → ไปหน้าสุดท้าย (รายการล่าสุด)
  if (v[0] === 'bookings') await loadLatestBookings();
});

// เปลี่ยนห้องประชุมที่กรอง → ไปหน้าสุดท้ายของผลลัพธ์ (ไม่ต้องโหลดใหม่จากเซิร์ฟเวอร์)
watch(roomFilter, () => {
  page.value = pageCount.value;
});

function shiftMonth(delta) {
  const m = calMonth.value;
  calMonth.value = delta === 0 ? new Date(new Date().getFullYear(), new Date().getMonth(), 1) : new Date(m.getFullYear(), m.getMonth() + delta, 1);
}

/* ---------- รายละเอียดการจอง ---------- */
const detailOpen = ref(false);
const detail = ref(null);
const progressFor = ref(null); // รายการที่กำลังดูความคืบหน้า

function openDetail(r) {
  detail.value = r;
  detailOpen.value = true;
}

/* ---------- ฟอร์มจอง ---------- */
const bookingOpen = ref(false);
const bookingSaving = ref(false);
const bk = ref({ room_id: '', date: '', date_to: '', start_time: '', end_time: '', topic: '', attendees: 10 });
const conflict = ref([]);
const conflictBusy = ref(false);

/* ---------- สรุปช่วงวันที่จอง (แสดงใต้ช่องวันที่) ---------- */
const bookingRangeDays = computed(() => {
  const a = String(bk.value.date || '').slice(0, 10);
  const b = String(bk.value.date_to || bk.value.date || '').slice(0, 10);
  if (!a || !b) return 0;
  const d1 = new Date(a + 'T00:00:00');
  const d2 = new Date(b + 'T00:00:00');
  if (isNaN(d1) || isNaN(d2)) return 0;
  return Math.max(1, Math.round((d2 - d1) / 86400000) + 1);
});
const bookingRangeText = computed(() => {
  const a = String(bk.value.date || '').slice(0, 10);
  if (!a) return '';
  const b = String(bk.value.date_to || '').slice(0, 10);
  if (!b || b === a) return UI.date(a);
  return UI.date(a) + ' – ' + UI.date(b);
});

const availableRooms = computed(() => rooms.value.filter((r) => r.status === 'available'));

/** ห้องที่เลือกในฟอร์มจอง — ใช้แสดงอุปกรณ์และสถานะใต้ช่องเลือกห้อง */
const selectedRoom = computed(
  () => rooms.value.find((r) => Number(r.id) === Number(bk.value.room_id)) || null,
);

function openBookingForm() {
  bk.value = { room_id: '', date: UI.today(), date_to: UI.today(), start_time: '', end_time: '', topic: '', attendees: 10 };
  conflict.value = [];
  bookingOpen.value = true;
}

/** "ถึงวันที่" ต้องไม่ก่อน "วันที่ใช้" — ปรับให้อัตโนมัติเมื่อเปลี่ยนวันที่เริ่ม */
watch(() => bk.value.date, (d) => {
  if (!bk.value.date_to || bk.value.date_to < d) bk.value.date_to = d;
});

/** ตรวจว่าช่วงเวลาที่เลือกถูกจองไว้แล้วหรือยัง (รองรับหลายวัน) */
async function checkConflict() {
  const { room_id, date, date_to, start_time, end_time } = bk.value;
  if (!room_id || !date || !start_time || !end_time) {
    conflict.value = [];
    return;
  }
  conflictBusy.value = true;
  try {
    const data = await api.get(
      '/room-bookings/conflicts?room_id=' + encodeURIComponent(room_id) +
        '&date=' + encodeURIComponent(date) +
        '&date_to=' + encodeURIComponent(date_to || date) +
        '&start_time=' + encodeURIComponent(start_time) +
        '&end_time=' + encodeURIComponent(end_time),
    );
    conflict.value = data.conflicts || [];
  } catch (e) {
    /* ignore */
  } finally {
    conflictBusy.value = false;
  }
}

watch(() => [bk.value.room_id, bk.value.date, bk.value.date_to, bk.value.start_time, bk.value.end_time], checkConflict);

async function submitBooking() {
  if (conflict.value.length) return UI.toast('ช่วงเวลานี้ถูกจองไว้แล้ว ไม่สามารถจองซ้ำได้', 'error');
  if (!bk.value.room_id || !bk.value.date) return UI.toast('กรุณาเลือกห้องประชุมและวันที่', 'error');
  if (bk.value.date_to && bk.value.date_to < bk.value.date) {
    return UI.toast('ถึงวันที่ต้องไม่ก่อนวันที่เริ่มใช้ห้อง', 'error');
  }
  if (!bk.value.topic.trim()) return UI.toast('กรุณากรอกหัวข้อการประชุม', 'error');
  bookingSaving.value = true;
  try {
    const res = await api.post('/room-bookings', {
      room_id: bk.value.room_id,
      date: bk.value.date,
      date_to: bk.value.date_to || bk.value.date,
      start_time: bk.value.start_time,
      end_time: bk.value.end_time,
      topic: bk.value.topic.trim(),
      attendees: parseInt(bk.value.attendees, 10) || 0,
    });
    UI.toast(res.message);
    bookingOpen.value = false;
    await loadBookings();
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    bookingSaving.value = false;
  }
}

/** ช่วงวันที่ของการจอง — จองหลายวันแสดง "วันที่เริ่ม – ถึงวันที่" */
function dateRangeText(r) {
  if (!r) return '-';
  const from = UI.date(r.date);
  const to = r.date_to ? String(r.date_to).slice(0, 10) : '';
  if (!to || to === String(r.date || '').slice(0, 10)) return from;
  return from + ' – ' + UI.date(to);
}

/**
 * ข้อความ "วันที่" ของรายการที่ชนเวลา — ใช้ในกล่องแจ้งเตือนตอนจอง
 *   ผู้ใช้สั่ง 30 พ.ย. 2569: ต้องเห็นว่าชนกับ "วันไหน" ไม่ใช่แค่เวลา
 *   (เจอจริง: ผู้ใช้คิดว่ากำลังจอง 4 ธ.ค. แต่รายการที่ชนเป็น 30 พ.ย.)
 */
function conflictDayText(c) {
  return 'วันที่ ' + dateRangeText(c);
}

/* ---------- อนุมัติ ---------- */
const finalOpen = ref(false);
const finalTarget = ref(null);

/** ปุ่มอนุมัติ/ไม่อนุมัติตามสิทธิ์ — คืนรายการปุ่มที่ควรแสดง */
function buttonsFor(r) {
  const btns = [];
  const isPending = r.status === 'pending';
  const next = UI.approvalDone(r) + 1;
  const required = r.required_levels || 1;
  if (isPending && next <= required && canApproveLevel(next)) {
    if (next >= required) btns.push({ label: '● อนุมัติ', kind: 'final' });
    else btns.push({ label: '● อนุมัติขั้นต้น', kind: 'approve' });
  }
  if (isPending && canDecideRoom.value) btns.push({ label: '✕ ไม่อนุมัติ', kind: 'reject', danger: true });
  return btns;
}

function onRoomButton(r, kind) {
  if (kind === 'final') {
    finalTarget.value = r;
    finalOpen.value = true;
  } else {
    decide(r, kind);
  }
}

/** ขั้นสุดท้าย: เปิดรายละเอียดแล้วกดยืนยันอีกครั้ง */
async function confirmFinalApprove() {
  finalOpen.value = false;
  await decideDirect(finalTarget.value, 'approve');
}

async function decide(r, action) {
  const label = action === 'approve' ? 'อนุมัติ' : 'ไม่อนุมัติ';
  // ผู้ใช้สั่ง 18 พ.ย. 2569: จองหลายวันต้องแสดงช่วงวันที่ ("19/11/2569 – 29/11/2569")
  const yes = await UI.confirm(`ต้องการ${label}การจองห้อง "${r.room_name}" วันที่ ${dateRangeText(r)} ใช่หรือไม่?`, {
    okText: label,
    danger: action !== 'approve',
  });
  if (!yes) return;
  await decideDirect(r, action);
}

async function decideDirect(r, action) {
  if (!r) return;
  try {
    const res = await api.put(`/room-bookings/${r.id}/${action}`, {});
    UI.toast(res.message);
    // อัปเดตเฉพาะแถวนี้ ถ้าอัปเดตไม่ได้ค่อยโหลดใหม่
    if (!applyRow(bookings.value, r.id, res, null)) await loadBookings();
    /*
     * หน้าต่างรายละเอียดถือ "ออบเจกต์เดิม" อยู่ แต่ applyRow แทนที่ด้วยออบเจกต์ใหม่
     * → ต้องชี้ detail/finalTarget ไปที่แถวใหม่ ไม่งั้นสถานะในหน้าต่างจะค้าง (ผู้ใช้สั่ง 4 ธ.ค. 2569)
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

/**
 * ผู้ใช้ยกเลิก/ลบรายการนี้ได้หรือไม่ (ผู้ใช้สั่ง 4 ธ.ค. 2569)
 *   · admin → ทุกแถว
 *   · ผู้อนุมัติการจองห้องประชุม (ขั้นใดขั้นหนึ่ง ที่ตั้งไว้ในหน้า "+ เพิ่มเจ้าหน้าที่") → ทุกแถว
 *   · เจ้าของรายการ → เฉพาะที่ยังรออนุมัติ
 */
function canDeleteRow(r) {
  if (Auth.isAdmin()) return true;
  if (canDecideRoom.value) return true;
  return r.user_id === Auth.user.id && r.status === 'pending';
}

async function removeBooking(r) {
  // ผู้ใช้สั่ง 4 ธ.ค. 2569: ต้องมีหน้าต่างยืนยันการยกเลิกก่อน แล้วรายการถูกลบออกจากระบบ
  const yes = await UI.confirm(
    `ยืนยันการยกเลิกการจองห้องประชุม "${r.room_name}" วันที่ ${dateRangeText(r)} ใช่หรือไม่?\n\nเมื่อยืนยันแล้วรายการนี้จะถูกลบออกจากระบบ`,
    { danger: true, okText: 'ยืนยันการยกเลิก' },
  );
  if (!yes) return;
  try {
    const res = await api.del('/room-bookings/' + r.id);
    UI.toast(res.message);
    // เอาแถวออกทันที ตารางไม่ต้องหายไปทั้งหน้า
    if (!removeRow(bookings.value, r.id)) await loadBookings();
    if (detail.value && String(detail.value.id) === String(r.id)) detailOpen.value = false;
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/* ---------- ฟอร์มห้องประชุม (admin) ---------- */
const roomFormOpen = ref(false);
const roomSaving = ref(false);
const editingRoom = ref(null);
const rf = ref({ id: null, name: '', capacity: 10, location: '', status: 'available', equipment: '', notes: '' });

function openRoomCreate() {
  editingRoom.value = null;
  rf.value = { id: null, name: '', capacity: 10, location: '', status: 'available', equipment: '', notes: '' };
  roomFormOpen.value = true;
}

function openRoomEdit(r) {
  editingRoom.value = r;
  rf.value = {
    id: r.id,
    name: r.name || '',
    capacity: r.capacity || 10,
    location: r.location || '',
    status: r.status || 'available',
    equipment: r.equipment || '',
    notes: r.notes || '',
  };
  roomFormOpen.value = true;
}

async function saveRoom() {
  if (!rf.value.name.trim()) return UI.toast('กรุณากรอกชื่อห้องประชุม', 'error');
  roomSaving.value = true;
  try {
    const data = {
      name: rf.value.name.trim(),
      capacity: parseInt(rf.value.capacity, 10) || 0,
      location: rf.value.location.trim(),
      equipment: rf.value.equipment.trim(),
      status: rf.value.status,
      notes: rf.value.notes.trim(),
    };
    const res = rf.value.id ? await api.put('/rooms/' + rf.value.id, data) : await api.post('/rooms', data);
    UI.toast(res.message);
    roomFormOpen.value = false;
    await loadRooms();
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    roomSaving.value = false;
  }
}

async function removeRoom(r) {
  const yes = await UI.confirm(`ต้องการลบห้องประชุม "${r.name}" ใช่หรือไม่?`, { danger: true, okText: 'ลบ' });
  if (!yes) return;
  try {
    const res = await api.del('/rooms/' + r.id);
    UI.toast(res.message);
    await loadRooms();
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/* ---------- ผู้อนุมัติ (admin) ---------- */
const approversOpen = ref(false);
const approversSaving = ref(false);
const approvers = ref([]);
const level1 = ref([]);
const level2 = ref([]);

async function openApprovers() {
  try {
    const data = await api.get('/room/approvers');
    const cur = data.approvers || { 1: [], 2: [] };
    approvers.value = data.staff || [];
    level1.value = (cur[1] || []).map(Number);
    level2.value = (cur[2] || []).map(Number);
    approversOpen.value = true;
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

async function saveApprovers() {
  approversSaving.value = true;
  try {
    const res = await api.put('/room/approvers', { level1: level1.value, level2: level2.value });
    UI.toast(res.message);
    approversOpen.value = false;
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    approversSaving.value = false;
  }
}

/* ---------- ดาวน์โหลด Excel ---------- */
const STATUS_TH = { pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', rejected: 'ไม่อนุมัติ', cancelled: 'ยกเลิก' };

function openExportDialog() {
  ExportFilterDialog.open({
    years: [new Date().getFullYear() + 543, new Date().getFullYear() + 542],
    title: 'จองห้องประชุม',
    getRows: async (yBE, m, wkStart, wkEnd) => {
      const url = '/room-bookings' + (yBE ? '?year=' + yBE : '');
      const data = await api.get(url);
      let rows = ExportFilterDialog.filterRows(data.bookings || [], 'date', yBE, m, wkStart, wkEnd);
      // เคารพตัวกรองห้องประชุมที่เลือกอยู่ (ผู้ใช้สั่ง 30 พ.ย. 2569)
      if (roomFilter.value) rows = rows.filter((r) => Number(r.room_id) === Number(roomFilter.value));
      const headers = ['วันที่', 'ห้องประชุม', 'รองรับ (คน)', 'ผู้จอง', 'เวลา', 'หัวข้อการประชุม', 'ผู้เข้าร่วม', 'สถานะ'];
      const out = rows.map((r) => [
        r.date ? dateRangeText(r) : '',
        r.room_name || '',
        r.room_capacity || '',
        r.full_name || '',
        `${UI.time(r.start_time)} - ${UI.time(r.end_time)}`,
        r.topic || '',
        r.attendees || '',
        STATUS_TH[r.status] || r.status || '',
      ]);
      return { rows: out, headers, fileName: 'จองห้องประชุม' };
    },
  });
}
</script>

<template>
  <div class="page-head">
    <div>
      <div class="page-title"><span class="pi">⌂</span>จองห้องประชุม</div>
      <div class="page-desc">จองห้องประชุมสำหรับการประชุมหรืออบรม รอผู้ดูแลระบบอนุมัติ</div>
    </div>
    <div v-if="Auth.isAdmin()" style="display: flex; gap: 10px; flex-wrap: wrap">
      <button class="btn btn-primary" @click="openRoomCreate">+ เพิ่มห้องประชุม</button>
      <button class="btn btn-outline" @click="openApprovers">+ เพิ่มเจ้าหน้าที่</button>
    </div>
  </div>

  <!-- ---------- แท็บ ---------- -->
  <div class="tabs">
    <button id="r-tab-bookings" class="tab" :class="{ active: tab === 'bookings' }" @click="tab = 'bookings'">
      ◷ การจองห้องประชุม
    </button>
    <button id="r-tab-list" class="tab" :class="{ active: tab === 'list' }" @click="tab = 'list'">
      ⌂ รายการห้องประชุม
    </button>
  </div>

  <!-- ---------- แท็บ: รายการห้องประชุม ---------- -->
  <div v-if="tab === 'list'" class="card">
    <div class="card-title">⌂ รายการห้องประชุม ({{ rooms.length }} ห้อง)</div>
    <div v-if="roomsLoading" class="center-load"><span class="spin"></span> กำลังโหลดข้อมูล...</div>
    <div v-else-if="rooms.length === 0" class="empty-state"><span class="em">⌂</span>ยังไม่มีข้อมูลห้องประชุม</div>
    <div v-else class="table-wrap">
      <table class="tbl">
        <thead>
          <tr>
            <th>ชื่อห้อง</th>
            <th class="num">รองรับ (คน)</th>
            <th>สถานที่ตั้ง</th>
            <th>อุปกรณ์</th>
            <th>สถานะ</th>
            <th v-if="Auth.isAdmin()">จัดการ</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rooms" :key="r.id">
            <td>{{ r.name }}</td>
            <td class="num">{{ r.capacity }}</td>
            <td>{{ r.location }}</td>
            <td>{{ r.equipment }}</td>
            <td><StatusBadge :status="r.status" /></td>
            <td v-if="Auth.isAdmin()">
              <div class="status-btns">
                <button class="btn btn-xs btn-outline" @click="openRoomEdit(r)">✎</button>
                <button class="btn btn-xs btn-outline danger-btn" @click="removeRoom(r)">✕</button>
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
      <button class="btn btn-primary" @click="openBookingForm">⌂ จองห้องประชุม</button>
      <select id="rb-year" v-model="yearFilter" style="width: fit-content">
        <option :value="String(curYear + 1)">{{ curYear + 1 }}</option>
        <option :value="String(curYear)">{{ curYear }}</option>
        <option :value="String(curYear - 1)">{{ curYear - 1 }}</option>
        <option value="">ทุกปี</option>
      </select>
      <!-- ตัวกรองห้องประชุม (ผู้ใช้สั่ง 30 พ.ย. 2569) -->
      <select id="rb-room-filter" v-model="roomFilter" style="width: fit-content" title="กรองตามห้องประชุม">
        <option value="">ทุกห้องประชุม</option>
        <option v-for="r in rooms" :key="r.id" :value="String(r.id)">{{ r.name }}</option>
      </select>
      <button id="rb-view-toggle" class="btn btn-outline" @click="toggleCalView">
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

    <div class="card">
      <div v-if="bookingsLoading" class="center-load"><span class="spin"></span> กำลังโหลดข้อมูล...</div>
      <div v-else-if="bookingsError" class="empty-state"><span class="em">⚠️</span>{{ bookingsError }}</div>

      <!-- มุมมองปฏิทิน -->
      <template v-else-if="calView">
        <div class="card-title">🗓️ มุมมองปฏิทิน</div>
        <BookingCalendar :bookings="filteredBookings" :month="calMonth" @pick="openDetail" @shift="shiftMonth" />
      </template>

      <!-- มุมมองตาราง -->
      <template v-else>
        <div class="card-title">▭ รายการจองทั้งหมด</div>
        <!-- เลขหน้า (ด้านบนขวา · หน้าละ 25 รายการ · หน้า 1 = รายการแรก · หน้าสุดท้าย = ล่าสุด) -->
        <Pagination :total="filteredBookings.length" :per-page="PER_PAGE" :page="curPage" @update:page="page = $event" />
        <div v-if="filteredBookings.length === 0" class="empty-state">
          <span class="em">⌂</span>
          {{ roomFilter ? 'ไม่มีรายการจองของห้องประชุมที่เลือก' : 'ยังไม่มีรายการจอง' }}
        </div>
        <div v-else class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>วันที่</th>
                <th>เวลา</th>
                <th>วันเขียนจอง</th>
                <th>ห้องประชุม</th>
                <th>ผู้จอง</th>
                <th>หัวข้อการประชุม</th>
                <th class="num">ผู้เข้าร่วม</th>
                <th>สถานะ</th>
                <th>จัดการ</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in pagedBookings" :key="r.id">
                <td>{{ dateRangeText(r) }}</td>
                <td>{{ UI.time(r.start_time) }} - {{ UI.time(r.end_time) }}</td>
                <td class="nowrap">{{ UI.date(r.created_at) }}</td>
                <td>
                  <div>{{ r.room_name }}</div>
                  <div class="hint">รองรับ {{ r.room_capacity }} คน</div>
                </td>
                <td>
                  <!-- ผู้ใช้สั่ง 12 พ.ย. 2569: แสดงแค่ชื่อ-นามสกุล (ไม่ต้องมีชื่อผู้ใช้ @...) -->
                  <div>{{ UI.personName(r) }}</div>
                </td>
                <td>{{ r.topic }}</td>
                <td class="num">{{ r.attendees }}</td>
                <td>
                  <div>
                    <StatusBadge :status="r.status" />
                    <div
                      style="cursor: pointer"
                      title="ดูความคืบหน้าการอนุมัติ"
                      @click="progressFor = r"
                    >
                      <ApprovalPill :row="r" />
                    </div>
                  </div>
                </td>
                <td>
                  <div class="status-btns">
                    <button
                      v-for="(b, bi) in buttonsFor(r)"
                      :key="bi"
                      class="btn btn-xs btn-outline"
                      :class="{ 'danger-btn': b.danger }"
                      @click="onRoomButton(r, b.kind)"
                    >
                      {{ b.label }}
                    </button>
                    <!-- ยกเลิก/ลบ: admin · ผู้อนุมัติการจองห้องประชุม · เจ้าของ (เฉพาะรออนุมัติ) — ผู้ใช้สั่ง 4 ธ.ค. 2569 -->
                    <button
                      v-if="canDeleteRow(r)"
                      class="btn btn-xs btn-outline danger-btn"
                      :title="Auth.isAdmin() ? 'ลบรายการจอง' : 'ยกเลิกการจอง (ลบออกจากระบบ)'"
                      @click="removeBooking(r)"
                    >
                      {{ Auth.isAdmin() ? '✕' : '✕ ยกเลิก' }}
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-for="r in bookings.filter((x) => x.note)" :key="'n' + r.id" class="hint" style="margin-top: 10px">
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
  <AppModal v-if="detailOpen" title="▭ รายละเอียดการจอง" size="lg" footer @close="detailOpen = false">
    <div v-if="detail" class="form-grid">
      <div class="form-group">
        <label>ห้องประชุม</label>
        <div>{{ detail.room_name }} (รองรับ {{ detail.room_capacity }} คน)</div>
      </div>
      <div class="form-group">
        <label>วันที่</label>
        <div>{{ dateRangeText(detail) }}</div>
      </div>
      <div class="form-group">
        <label>เวลา</label>
        <div>{{ UI.time(detail.start_time) }} - {{ UI.time(detail.end_time) }}</div>
      </div>
      <div class="form-group">
        <label>ผู้จอง</label>
        <div>{{ UI.personName(detail) }}</div>
      </div>
      <div class="form-group full">
        <label>หัวข้อการประชุม</label>
        <div>{{ detail.topic }}</div>
      </div>
      <div class="form-group">
        <label>ผู้เข้าร่วม</label>
        <div>{{ detail.attendees || 0 }} คน</div>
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
      <button class="btn btn-outline" @click="detailOpen = false">ปิด</button>
      <button
        v-for="(b, bi) in (detail ? buttonsFor(detail) : [])"
        :key="bi"
        class="btn"
        :class="b.danger ? 'btn-danger' : 'btn-primary'"
        :data-kind="b.kind"
        @click="onRoomButton(detail, b.kind)"
      >
        {{ b.label }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- ความคืบหน้าการอนุมัติ (คลิกที่ป้าย) ---------- -->
  <AppModal
    v-if="progressFor"
    title="▭ ความคืบหน้าการอนุมัติ"
    @close="progressFor = null"
  >
    <ApprovalSteps :record="progressFor" :level-names="LEVEL_NAMES" />
  </AppModal>

  <!-- ---------- ฟอร์มจอง ---------- -->
  <AppModal v-if="bookingOpen" title="⌂ จองห้องประชุม" footer @close="bookingOpen = false">
    <div class="form-grid">
      <div class="form-group full">
        <label>ห้องประชุม <span class="req"> *</span></label>
        <div v-if="availableRooms.length === 0" class="hint">⚠️ ไม่มีห้องประชุมที่ว่างในขณะนี้</div>
        <select v-else id="rb-room" v-model="bk.room_id">
          <option v-for="r in availableRooms" :key="r.id" :value="r.id">
            {{ r.name }} (รองรับ {{ r.capacity }} คน)
          </option>
        </select>
        <!-- คำอธิบายห้องที่เลือก: อุปกรณ์ (จากคอลัมน์ equipment) และสถานะ (จากคอลัมน์ status) -->
        <div v-if="selectedRoom" class="room-info">
          <div>อุปกรณ์: {{ selectedRoom.equipment || 'ไม่ระบุ' }}</div>
          <div>
            สถานะ: <StatusBadge :status="selectedRoom.status" />
          </div>
        </div>
      </div>
      <div class="form-group">
        <label>วันที่ใช้ <span class="req"> *</span></label>
        <input id="rb-date" v-model="bk.date" type="date" :min="UI.today()" />
      </div>
      <!-- ผู้ใช้สั่ง 18 พ.ย. 2569: เพิ่ม "ถึงวันที่" (ไว้ก่อนส่วนเวลาสิ้นสุด) -->
      <div class="form-group">
        <label>ถึงวันที่</label>
        <input id="rb-date-to" v-model="bk.date_to" type="date" :min="bk.date || UI.today()" />
      </div>
      <!-- สรุปช่วงวันที่ที่จะจอง (กันเข้าใจผิดว่าจองวันเดียว ในขณะที่ช่วงครอบวันอื่นด้วย)
           ผู้ใช้สั่ง 30 พ.ย. 2569 -->
      <div v-if="bookingRangeText" id="rb-range-summary" class="hint full" style="margin-top: -4px">
        ช่วงที่จอง: {{ bookingRangeText }}{{ bookingRangeDays > 1 ? ' (' + bookingRangeDays + ' วัน)' : '' }}
      </div>
      <div class="form-group">
        <label>เวลาเริ่ม</label>
        <input id="rb-start" v-model="bk.start_time" type="time" />
      </div>
      <div class="form-group">
        <label>เวลาสิ้นสุด</label>
        <input id="rb-end" v-model="bk.end_time" type="time" />
      </div>
      <div class="form-group full">
        <label>หัวข้อการประชุม/กิจกรรม <span class="req"> *</span></label>
        <input id="rb-topic" v-model="bk.topic" placeholder="เช่น ประชุมคณะกรรมการประเมินผล" />
      </div>
      <div class="form-group">
        <label>จำนวนผู้เข้าร่วม</label>
        <input id="rb-att" v-model.number="bk.attendees" type="number" min="1" />
      </div>

      <!-- แจ้งเตือนช่วงเวลาชน -->
      <div v-if="conflict.length" class="form-group full">
        <div style="background: #fef2f2; border: 1px solid #fecaca; color: #b91c1c; border-radius: 10px; padding: 12px 14px">
          <div style="font-weight: 700; margin-bottom: 6px">⚠️ ช่วงเวลานี้มีผู้จองไว้ก่อนแล้ว — ไม่สามารถจองได้</div>
          <div v-for="(c, i) in conflict" :key="i" style="margin-top: 4px">
            <!-- แสดง "วันที่" ของรายการที่ชนด้วย — กันเข้าใจผิดว่าเป็นวันเดียวกับที่กำลังจอง
                 (เจอจริง 30 พ.ย. 2569: ผู้ใช้คิดว่าจอง 4 ธ.ค. แต่ช่องวันที่ใช้ยังเป็นวันอื่น) -->
            • <b>{{ conflictDayText(c) }}</b> · {{ UI.personName(c) }} — {{ c.topic }}
            ({{ UI.time(c.start_time) }} - {{ UI.time(c.end_time) }})
          </div>
        </div>
      </div>
      <div v-else-if="conflictBusy" class="hint full">กำลังตรวจสอบช่วงเวลาว่าง...</div>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="bookingSaving" @click="bookingOpen = false">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="bookingSaving || conflict.length > 0" @click="submitBooking">
        {{ bookingSaving ? 'กำลังส่ง...' : '📨 ส่งคำขอจอง' }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- ฟอร์มห้องประชุม ---------- -->
  <AppModal
    v-if="roomFormOpen"
    :title="rf.id ? '✎ แก้ไขห้องประชุม' : '+ เพิ่มห้องประชุม'"
    footer
    @close="roomFormOpen = false"
  >
    <div class="form-grid">
      <div class="form-group">
        <label>ชื่อห้องประชุม <span class="req"> *</span></label>
        <input id="rf-name" v-model="rf.name" placeholder="เช่น ห้องประชุมใหญ่ ชั้น 2" />
      </div>
      <div class="form-group">
        <label>รองรับจำนวน (คน)</label>
        <input id="rf-cap" v-model.number="rf.capacity" type="number" min="1" />
      </div>
      <div class="form-group">
        <label>สถานที่ตั้ง</label>
        <input id="rf-loc" v-model="rf.location" placeholder="เช่น อาคารอำนวยการ ชั้น 2" />
      </div>
      <div class="form-group">
        <label>สถานะ</label>
        <select id="rf-status" v-model="rf.status">
          <option value="available">พร้อมใช้</option>
          <option value="maintenance">ซ่อมบำรุง/ปิดใช้</option>
        </select>
      </div>
      <div class="form-group full">
        <label>อุปกรณ์ภายในห้อง</label>
        <input id="rf-eq" v-model="rf.equipment" placeholder="เช่น โปรเจกเตอร์, จอ, เครื่องเสียง" />
      </div>
      <div class="form-group full">
        <label>หมายเหตุ</label>
        <input id="rf-notes" v-model="rf.notes" />
      </div>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="roomSaving" @click="roomFormOpen = false">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="roomSaving" @click="saveRoom">
        {{ roomSaving ? 'กำลังบันทึก...' : '▽ บันทึก' }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- ผู้อนุมัติห้องประชุม ---------- -->
  <AppModal
    v-if="approversOpen"
    title="+ เพิ่มเจ้าหน้าที่ (สิทธิ์อนุมัติการจองห้องประชุม/ยานพาหนะ)"
    size="lg"
    footer
    @close="approversOpen = false"
  >
    <p class="hint" style="margin-bottom: 12px">
      เลือกเจ้าหน้าที่และกำหนดสิทธิ์การอนุมัติ — ผู้อนุมัติขั้นต้น (ขั้นที่ 1) และ ผู้อนุมัติ
      (ขั้นสุดท้าย) ใช้ร่วมกันทั้งการจองห้องประชุมและจองยานพาหนะ ผู้ดูแลระบบมีสิทธิ์ครบทุกขั้นอยู่แล้ว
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
          <tr v-for="u in approvers" :key="u.id">
            <td>{{ UI.personName(u) }}</td>
            <td>{{ u.position || '-' }}</td>
            <td style="text-align: center">
              <input v-model="level1" class="ra-l1" type="checkbox" :value="u.id" />
            </td>
            <td style="text-align: center">
              <input v-model="level2" class="ra-l2" type="checkbox" :value="u.id" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="approversSaving" @click="approversOpen = false">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="approversSaving" @click="saveApprovers">
        {{ approversSaving ? 'กำลังบันทึก...' : '▽ บันทึกสิทธิ์' }}
      </button>
    </template>
  </AppModal>

  <!-- ---------- ยืนยันอนุมัติขั้นสุดท้าย ---------- -->
  <AppModal v-if="finalOpen" title="● อนุมัติการใช้ห้องประชุม" size="lg" footer @close="finalOpen = false">
    <div v-if="finalTarget" class="form-grid">
      <div class="form-group">
        <label>ห้องประชุม</label>
        <div>{{ finalTarget.room_name }}</div>
      </div>
      <div class="form-group">
        <label>วันที่</label>
        <div>{{ dateRangeText(finalTarget) }}</div>
      </div>
      <div class="form-group">
        <label>เวลา</label>
        <div>{{ UI.time(finalTarget.start_time) }} - {{ UI.time(finalTarget.end_time) }}</div>
      </div>
      <div class="form-group">
        <label>ผู้จอง</label>
        <div>{{ UI.personName(finalTarget) }}</div>
      </div>
      <div class="form-group full">
        <label>หัวข้อการประชุม</label>
        <div>{{ finalTarget.topic }}</div>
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
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของระบบเดิมทั้งหมด */

/* คำอธิบายห้องที่เลือก (อุปกรณ์ / สถานะ) ใต้ช่องเลือกห้องประชุม */
.room-info {
  margin-top: 8px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--muted);
}
</style>
