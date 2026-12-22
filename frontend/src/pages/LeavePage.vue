<script setup>
/**
 * LeavePage — เมนู 5/6: ขออนุญาตลา
 *
 * ย้ายจาก src/views/LeaveView.js (1,735 บรรทัด) เป็น Vue SFC
 *
 * หน้านี้มีแท็บย่อยหลายแท็บที่เห็นไม่เหมือนกันตามสิทธิ์:
 *   กลุ่มผู้ขอ   general (ลาป่วย/กิจ/คลอด) · vacation (ลาพักผ่อน) · general-school (สถานศึกษา)
 *   กลุ่มผู้ดูแล balance · settings-approver · settings-approver-school
 *   สถิติ        leave-stats · vac-stats · my-stats
 *
 * ผู้ใช้แต่ละกลุ่มเห็นแท็บต่างกัน:
 *   เจ้าหน้าที่สถานศึกษา → เฉพาะแท็บสถานศึกษา + สถิติของตัวเอง
 *   เจ้าหน้าที่ สพป.        → เฉพาะแท็บ สพป. + สถิติทุกแบบ (ยกเว้นสถิติของสถานศึกษา)
 *   admin                    → เห็นทั้งหมด
 *
 * แต่ละส่วนแยกเป็น component:
 *   LeaveForm.vue         — ฟอร์มยื่น/แก้ไขคำขอลา
 *   LeaveDoc.vue          — ใบลา A4 พร้อมพิมพ์
 *   LeaveReview.vue       — หน้าต่างผู้ตรวจสอบ (แก้สถิติได้)
 *   LeaveApproveNote.vue  — ความเห็นผู้บังคับบัญชาขั้นต้น
 *   LeaveBalance.vue      — แท็บวันลาพักผ่อนสะสม
 *   LeaveApprovers.vue    — ตั้งค่าเจ้าหน้าที่การลา 3 ลำดับ
 *   LeaveStats.vue        — แท็บสถิติ 3 แบบ
 */
import { ref, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import api from '../api/client.js';
import { UI } from '../ui/ui.js';
import { Auth } from '../stores/auth.js';
import { applyRow, removeRow } from '../lib/row-update.js';
import { approvePositionOptions } from '../lib/approve-position.js';
import StatusBadge from '../components/ui/StatusBadge.vue';
import ApprovalSteps from '../components/ui/ApprovalSteps.vue';
import LeaveForm from '../components/ui/LeaveForm.vue';
import LeaveDoc from '../components/ui/LeaveDoc.vue';
import LeaveReview from '../components/ui/LeaveReview.vue';
import LeaveApproveNote from '../components/ui/LeaveApproveNote.vue';
import LeaveBalance from '../components/ui/LeaveBalance.vue';
import LeaveApprovers from '../components/ui/LeaveApprovers.vue';
import LeaveStats from '../components/ui/LeaveStats.vue';
import Pagination from '../components/ui/Pagination.vue';

/* ---------- นิยามแท็บ ---------- */
const LEAVE_GROUPS = [
  { key: 'general', label: '🤒 ขออนุญาตลาป่วย ลากิจ ลาคลอด', short: 'ลาป่วย / ลากิจ / ลาคลอด', btn: '🤒 ยื่นคำลาป่วย ลากิจ ลาคลอด', ugroup: 'office' },
  { key: 'vacation', label: '🏖️ ขออนุญาตลาพักผ่อน', short: 'ลาพักผ่อน', btn: '🏖️ ยื่นคำลาพักผ่อน', ugroup: 'office' },
  { key: 'general-school', label: '🏫 ลาป่วย ลากิจ ลาคลอด (สถานศึกษา)', short: 'ลาป่วย/ลากิจ/ลาคลอด (สถานศึกษา)', btn: '🤒 ยื่นคำลาป่วย ลากิจ ลาคลอด', ugroup: 'school' },
];
const ADMIN_GROUPS = [
  { key: 'balance', label: '◷ วันลาพักผ่อนสะสม', short: 'วันลาพักผ่อนสะสม' },
  { key: 'settings-approver', label: '⊛ เจ้าหน้าที่การลา สพป. (3 ลำดับ)', short: 'เจ้าหน้าที่การลา สพป.' },
  { key: 'settings-approver-school', label: '⊛ เจ้าหน้าที่การลาสถานศึกษา (3 ลำดับ)', short: 'เจ้าหน้าที่การลาสถานศึกษา' },
  { key: 'leave-stats', label: '📊 สถิติลาป่วย ลากิจ ลาคลอด', short: 'สถิติลา' },
  { key: 'vac-stats', label: '📊 สถิติลาพักผ่อน', short: 'สถิติลาพักผ่อน' },
  { key: 'my-stats', label: '📊 สถิติการลาของฉัน', short: 'สถิติการลาของฉัน' },
];

const isAdmin = computed(() => Auth.isAdmin());
const isSchool = computed(() => Auth.user && Auth.user.user_group === 'school');
/* ---------- สิทธิ์เจ้าหน้าที่การลา ---------- */
const approversData = ref(null);
const perPerson = ref(null);
const isLeaveStaff = ref(false);
/**
 * เป็น "เจ้าหน้าที่การลาของสถานศึกษา (3 ลำดับ)" หรือไม่ (ผู้ใช้สั่ง 11 พ.ย. 2569)
 *   → เจ้าหน้าที่ สพป. ที่ถูกกำหนดในสายสถานศึกษาเห็นแท็บ "ลาป่วย ลากิจ ลาคลอด (สถานศึกษา)"
 */
const isSchoolLeaveStaff = ref(false);
/**
 * สิทธิ์แท็บ "วันลาพักผ่อนสะสม" (ผู้ใช้สั่ง 11 พ.ย. 2569)
 *   canView = เห็นตาราง · canEdit = มีปุ่ม ✎ · isAdmin = เห็นปุ่มกำหนดเจ้าหน้าที่
 */
const balancePerm = ref({ canView: false, canEdit: false, isAdmin: false });

const canSeeAll = computed(() => isAdmin.value || isLeaveStaff.value);

/* ---------- แท็บที่ผู้ใช้คนนี้เข้าถึงได้ ---------- */
const groups = computed(() => {
  const myUgroup = isSchool.value ? 'school' : 'office';
  const out = isAdmin.value
    ? LEAVE_GROUPS.slice()
    : LEAVE_GROUPS.filter((g) => g.ugroup === myUgroup);
  /*
   * เจ้าหน้าที่การลาของสถานศึกษา (3 ลำดับ) ที่เป็นบัญชีฝั่ง สพป.
   * → ต้องเห็นแท็บ "ลาป่วย ลากิจ ลาคลอด (สถานศึกษา)" ด้วย (ผู้ใช้สั่ง 11 พ.ย. 2569)
   *   (บัญชีสถานศึกษาเห็นอยู่แล้วจาก ugroup = 'school')
   */
  if (!isSchool.value && (isAdmin.value || isSchoolLeaveStaff.value)) {
    const schoolTab = LEAVE_GROUPS.find((g) => g.key === 'general-school');
    if (schoolTab && !out.some((g) => g.key === schoolTab.key)) out.push(schoolTab);
  }
  /*
   * วันลาพักผ่อนสะสม: admin + ผู้ตรวจสอบ + เจ้าหน้าที่วันลาพักผ่อนสะสม
   * ⚠️ บัญชีสถานศึกษา "ห้ามเห็นแท็บนี้" (ผู้ใช้สั่ง 11 พ.ย. 2569)
   *    โรงเรียนไม่ใช้ระบบวันลาพักผ่อนสะสม (ไม่มีข้อมูลของโรงเรียนในตารางนั้น)
   */
  if (!isSchool.value && (isAdmin.value || isLeaveStaff.value || balancePerm.value.canView)) {
    out.push(ADMIN_GROUPS[0]);
  }
  // สถิติลาป่วย/กิจ/คลอด + สถิติลาพักผ่อน: เจ้าหน้าที่ สพป. เห็นทุกคน
  if (isAdmin.value || !isSchool.value) out.push(ADMIN_GROUPS[3], ADMIN_GROUPS[4]);
  // สถิติของฉัน: ทุกคนเห็น
  out.push(ADMIN_GROUPS[5]);
  // ตั้งค่าเจ้าหน้าที่การลา: admin เท่านั้น
  if (isAdmin.value) out.push(ADMIN_GROUPS[1], ADMIN_GROUPS[2]);
  return out;
});

/** แท็บที่ซ่อนปุ่มยื่นคำขอและแถวตัวกรอง */
const HIDE_FILTERS = ['balance', 'settings-approver', 'settings-approver-school'];
const STATS_TABS = ['leave-stats', 'vac-stats', 'my-stats'];

/* ---------- แท็บปัจจุบัน ----------
 * deep-link จาก URL: #/leave?tab=vacation (การ์ดแจ้งเตือนหน้าแรก)
 */
const current = ref('general');

/** route ปัจจุบัน ใช้ดู ?tab= ตอนผู้ใช้คลิกการ์ดบนหน้าแรก (deep-link) */
const route = useRoute();
/** เขียนแท็บลง URL (กดรีเฟรชแล้วอยู่แท็บเดิม) */
const router = useRouter();

/** รอบพิจารณาความชอบ: ปีงบประมาศเริ่มที่ ต.ค. */
function currentFY() {
  const d = new Date();
  return d.getMonth() >= 9 ? d.getFullYear() + 544 : d.getFullYear() + 543;
}

const fyOptions = computed(() => [currentFY() + 1, currentFY(), currentFY() - 1]);
const fy = ref('');
const round = ref('year');
const status = ref('');
const myOnly = ref(!canSeeAll.value);

/** ตัวเลือกรอบต้องผูกกับปีงบประมาณที่เลือก */
const roundOptions = computed(() => {
  const y = Number(fy.value) || currentFY();
  return [
    { value: 'year', label: `ในรอบปีงบประมาณ ${y}` },
    { value: 'round1', label: `รอบที่ 1 (1 ต.ค. ${y - 1} - 31 มี.ค. ${y})` },
    { value: 'round2', label: `รอบที่ 2 (1 เม.ย. - 30 ก.ย. ${y})` },
  ];
});

/**
 * ตั้งแท็บเริ่มต้นเมื่อเปิดหน้า
 *
 * ผู้ใช้สั่ง 5 พ.ย. 2569: **เปิดหน้า ขออนุญาตลา ให้อยู่แท็บ "ขออนุญาตลาพักผ่อน" เสมอ**
 *   → เลิกอ่านค่าที่จำไว้ใน localStorage (`leave_tab`)
 *   → ยังเคารพ `?tab=` ที่มาจากการ์ดแจ้งเตือนหน้าแรก (deep-link)
 *   → ถ้าแท็บนั้นเข้าไม่ได้ (เช่น บัญชีสถานศึกษา) ใช้แท็บลาแรกที่เข้าได้แทน
 *
 * ผู้ใช้สั่ง 11 พ.ย. 2569: **อยู่แท็บไหน กดรีเฟรชแล้วต้องอยู่แท็บนั้น**
 *   → เก็บแท็บปัจจุบันใน URL (`#/leave?tab=balance`) ด้วย `syncTabUrl()`
 *     · เปิดจากเมนู (`#/leave` ไม่มี ?tab=) → ยังเริ่มที่ "ลาพักผ่อน" เหมือนเดิม
 */
function pickInitialTab() {
  const q = route.query.tab || '';
  let t = q || 'vacation';
  if (!groups.value.some((g) => g.key === t)) {
    /*
     * แท็บที่ขอใช้ไม่ได้ → ใช้แท็บลาแรกที่บัญชีนี้เข้าได้จริง
     *
     * ⚠️ เดิมตกกลับเป็น 'general' ตายตัว → บัญชีสถานศึกษา (มีแต่แท็บ 'general-school')
     *   ได้ current = 'general' ที่ไม่มีปุ่มให้กด → เปิดหน้ามาไม่เห็นรายการเลย
     *   ต้องไปกดแท็บ "(สถานศึกษา)" เองถึงจะแสดง (ผู้ใช้แจ้ง 11 พ.ย. 2569
     *   · user 3411200862016)
     */
    t = groups.value.some((g) => g.key === 'vacation')
      ? 'vacation'
      : (groups.value[0] ? groups.value[0].key : 'general');
  }
  current.value = t;
  applyListScope(t);
  // ลิงก์ ?tab= ที่ไม่มีจริง/เข้าไม่ได้ → ให้ URL ตรงกับแท็บที่แสดงจริง
  if (q && q !== t) syncTabUrl(t);
}

/**
 * แท็บรายการลา (ป่วย/กิจ/คลอด · พักผ่อน · สถานศึกษา)
 * → เริ่มที่ปุ่ม "ขออนุญาตลาทั้งหมด" เสมอ (ผู้ที่ไม่มีสิทธิ์เห็นทั้งหมดเห็นได้เฉพาะของตน)
 */
function applyListScope(tabKey) {
  if (!LEAVE_GROUPS.some((g) => g.key === tabKey)) return;
  myOnly.value = !canSeeAll.value;
}

/** เขียนแท็บปัจจุบันลง URL เพื่อให้รีเฟรชแล้วอยู่แท็บเดิม (ไม่เพิ่มประวัติการกด back) */
function syncTabUrl(v) {
  if (String(route.query.tab || '') === v) return;
  router.replace({ path: route.path, query: { ...route.query, tab: v } }).catch(() => {});
}

function setTab(k, syncUrl = true) {
  current.value = k;
  applyListScope(k);
  if (syncUrl) syncTabUrl(k);
}

/**
 * ซ่อนปุ่มยื่นคำขอ — แท็บของสถานศึกษาไม่แสดงให้บัญชีฝั่ง สพป. (ผู้ใช้สั่ง 11 พ.ย. 2569)
 * (เจ้าหน้าที่การลาสายสถานศึกษาดูรายการได้ แต่ไม่ต้องยื่นคำลาแทนโรงเรียน)
 */
const hideSubmitRow = computed(() =>
  HIDE_FILTERS.includes(current.value)
  || STATS_TABS.includes(current.value)
  || (current.value === 'general-school' && !isSchool.value && !isAdmin.value),
);
const hideFilterRow = computed(() => HIDE_FILTERS.includes(current.value));
/** แท็บสถิติของฉันต้องเห็นปีงบประมาณด้วย ส่วนแท็บสถิติอื่นใช้แค่รอบ */
const showFy = computed(() => current.value !== 'my-stats');

const submitBtn = computed(() => {
  const meta = LEAVE_GROUPS.find((g) => g.key === current.value);
  return meta ? meta.btn : '';
});

/** โหมดของฟอร์มยื่นคำขอ */
const formMode = computed(() => (current.value === 'vacation' ? 'vacation' : 'general'));

/* ---------- โหลดสิทธิ์เจ้าหน้าที่การลา ---------- */
async function loadBalancePerm() {
  try {
    const d = await api.get('/leave-balance-staff');
    balancePerm.value = {
      canView: !!d.canView,
      canEdit: !!d.canEdit,
      isAdmin: !!d.isAdmin,
    };
  } catch {
    balancePerm.value = { canView: false, canEdit: false, isAdmin: false };
  }
}

onMounted(async () => {
  try {
    const la = await api.get('/leave-approvers-public');
    approversData.value = la.approvers;
    perPerson.value = la.perPerson || null;
    const uid = Auth.user.id;
    isLeaveStaff.value =
      (la.approvers['1'] || []).includes(uid) ||
      (la.approvers['2'] || []).includes(uid) ||
      (la.approvers['3'] || []).includes(uid);
    // สายสถานศึกษา (3 ลำดับ) — ตัดสินการเห็นแท็บ "ลาป่วย ลากิจ ลาคลอด (สถานศึกษา)"
    const schoolIds = ['1', '2', '3'].flatMap((lv) => (la.schoolApprovers || {})[lv] || []);
    isSchoolLeaveStaff.value = schoolIds.includes(uid);
  } catch {
    /* โหลดไม่ได้ = ไม่มีสิทธิ์พิจารณา */
  }
  await loadBalancePerm();
  loadTabBadges();
  pickInitialTab();
  await loadLatest();
});

// แท็บอาจยังเลือกไม่ได้ตอน mount (สิทธิ์โหลดช้า) → ตรวจซ้ำเมื่อสิทธิ์เปลี่ยน
watch(groups, () => pickInitialTab());

/*
 * ผู้ใช้คลิกการ์ดบนหน้าแรกที่ลิงก์มาที่ #/leave?tab=xxx
 *
 * ⚠️ เดิมใช้ location.hash อ่านตรง ๆ ทำได้เฉพาะตอนเปิดหน้าใหม่
 *   ถ้าผู้ใช้อยู่ที่หน้าลาอยู่แล้ว router จะไม่ remount component (เป็น route เดิม)
 *   → onMounted ไม่ทำงาน → กดการ์ดแล้วไม่เปลี่ยนแท็บ (ของเดิมเป็นบั๊กนี้อยู่ก่อนแล้ว)
 *   การดู route.query ผ่าน useRoute() จะทำให้ reactive และจับการเปลี่ยนค่าได้
 */
watch(() => route.query.tab, () => pickInitialTab());

/* ---------- ตารางรายการคำขอลา ---------- */
const rows = ref([]);
const loading = ref(false);
const loadError = ref('');

/*
 * แบ่งหน้า: หน้าละ 25 รายการ
 *   เรียงเก่า → ใหม่ → หน้า 1 = รายการแรก · หน้าสุดท้าย = รายการล่าสุด (เปิดที่หน้าสุดท้าย)
 *   เปลี่ยนตัวกรอง/แท็บ → กลับไปหน้า 1 (ดู watch ด้านล่าง)
 */
const PER_PAGE = 25;
const page = ref(1);
const pageCount = computed(() => Math.max(1, Math.ceil(rows.value.length / PER_PAGE)));
const curPage = computed(() => Math.min(page.value, pageCount.value));
const pagedRows = computed(() => {
  const start = (curPage.value - 1) * PER_PAGE;
  // แสดงจากล่างขึ้นบน: เลขรายการมาก (ใหม่กว่า) อยู่บนสุดของหน้านั้น
  return rows.value.slice(start, start + PER_PAGE).reverse();
});

/** โหลดแล้วไปหน้าสุดท้าย (รายการล่าสุด) — ใช้ตอนเปิดหน้า/เปลี่ยนตัวกรอง */
async function loadLatest() {
  await load();
  page.value = pageCount.value;
}

async function load() {
  if (HIDE_FILTERS.includes(current.value)) return; // แท็บนี้โหลดเอง
  if (STATS_TABS.includes(current.value)) return;
  loading.value = true;
  loadError.value = '';
  try {
    const meta = LEAVE_GROUPS.find((g) => g.key === current.value);
    const p = new URLSearchParams();
    if (status.value) p.set('status', status.value);
    // รอบใช้ได้เมื่อระบุปีงบประมาณ (เลือก "ทุกปี" = ไม่กรองช่วงวันที่)
    if (round.value && fy.value) p.set('round', round.value);
    if (current.value === 'vacation') p.set('group', 'vacation');
    else if (current.value === 'general' || current.value === 'general-school') p.set('group', 'general');
    if (meta && meta.ugroup) p.set('ugroup', meta.ugroup);
    if (fy.value) p.set('year', fy.value);

    const data = await api.get('/leaves' + (p.toString() ? '?' + p.toString() : ''));
    let list = data.requests || [];

    if (myOnly.value && Auth.user) {
      list = list.filter((r) => r.user_id === Auth.user.id);
    } else if (!myOnly.value && !isAdmin.value && isLeaveStaff.value && perPerson.value && Auth.user) {
      // ผู้ตรวจสอบ/ผู้อนุมัติเห็นเฉพาะรายการที่ตนเกี่ยวข้อง + ของตัวเอง
      list = list.filter((r) => {
        if (r.user_id === Auth.user.id) return true;
        // ผู้อนุมัติขั้นต้น/ผู้อนุมัติที่ถูกเลือกไว้ของคำขอใบนี้ (รวมขั้น 1 ผู้ตรวจสอบที่ admin เลือก)
        if (Number(r.chosen_level1_id) === Number(Auth.user.id)) return true;
        if (Number(r.chosen_level2_id) === Number(Auth.user.id)) return true;
        if (Number(r.chosen_level3_id) === Number(Auth.user.id)) return true;
        for (const lv of [1, 2, 3]) {
          // ขั้นที่มีคนถูกเลือกไว้ → คนเดิมในสายไม่ถือว่าเกี่ยวข้องกับขั้นนั้นแล้ว
          if (lv === 1 && Number(r.chosen_level1_id)) continue;
          if (lv === 2 && Number(r.chosen_level2_id)) continue;
          if (lv === 3 && Number(r.chosen_level3_id)) continue;
          // loop-exit: ตรงกับขั้นใดขั้นหนึ่งก็ถือว่าเกี่ยวข้อง ไม่ต้องเช็คขั้นที่เหลือ
          if (Number((perPerson.value[String(lv)] || {})[String(r.user_id)]) === Auth.user.id) return true; // loop-exit
        }
        return false;
      });
    }
    // เรียงจากเก่า → ใหม่ (backend ส่งมาใหม่ → เก่า)
    // → รายการที่ 1 (เก่าสุด) อยู่หน้า 1 รายการแรก · รายการล่าสุดอยู่หน้าสุดท้าย
    rows.value = list.slice().reverse();
  } catch (e) {
    rows.value = [];
    loadError.value = e.message;
  } finally {
    loading.value = false;
  }
}

watch([current, fy, round, status, myOnly], () => {
  // เปลี่ยนตัวกรอง → ไปหน้าสุดท้าย (รายการล่าสุด)
  loadLatest();
});

/* ---------- สิทธิ์กดปุ่ม ---------- */
/** ผู้อนุมัติที่ถูกเลือกไว้ของคำขอใบนี้ (ขั้น 1 = ผู้ตรวจสอบ · ขั้น 2 = ผู้อนุมัติขั้นต้น · ขั้น 3 = ผู้อนุมัติ) */
function hasChosenApprover(r, lvl) {
  if (lvl === 1) return Number(r.chosen_level1_id) > 0;
  if (lvl === 2) return Number(r.chosen_level2_id) > 0;
  if (lvl === 3) return Number(r.chosen_level3_id) > 0;
  return false;
}
function isChosenApprover(r, lvl) {
  if (!Auth.user) return false;
  if (lvl === 1) return Number(r.chosen_level1_id) === Number(Auth.user.id);
  if (lvl === 2) return Number(r.chosen_level2_id) === Number(Auth.user.id);
  if (lvl === 3) return Number(r.chosen_level3_id) === Number(Auth.user.id);
  return false;
}

function myLevels(r) {
  const out = [];
  for (const lvl of [1, 2, 3]) {
    if (Auth.isAdmin()) { out.push(lvl); continue; }
    // มีการเลือกผู้อนุมัติเอง → ขั้นนั้นเป็นของคนที่ถูกเลือกเท่านั้น (คนเดิมในสายกดไม่ได้)
    if (hasChosenApprover(r, lvl)) {
      if (isChosenApprover(r, lvl)) out.push(lvl);
      continue;
    }
    if (perPerson.value && perPerson.value[String(lvl)]) {
      if (Number((perPerson.value[String(lvl)] || {})[String(r.user_id)]) === Auth.user.id) out.push(lvl);
    } else if (approversData.value) {
      if ((approversData.value[lvl] || []).includes(Auth.user.id)) out.push(lvl);
    }
  }
  return out;
}

const isOwner = (r) => r.user_id === Auth.user?.id;
const level2Approved = (r) => (r.approvals || []).some((a) => a.level === 2);

/**
 * สายอนุมัติของคำขอนี้ เช่น [1,2,3] = ตรวจสอบ→ขั้นต้น→อนุมัติ | [1,3] = ข้ามขั้น ❷
 * มาจาก backend (อ่านค่าที่ admin เลือกไว้ในหน้าเจ้าหน้าที่การลา)
 * ไม่มีค่า (เช่นข้อมูลเก่า) → ค่าเริ่มต้น 3 ขั้นเหมือนเดิม
 */
const chainOf = (r) => (Array.isArray(r.chain) && r.chain.length ? r.chain : [1, 2, 3]);

/** ขั้นถัดไปที่ต้องกดอนุมัติ (เลขขั้น) หรือ null ถ้าไม่ต้องกด/จบแล้ว */
function nextLevelOf(r) {
  if (r.status !== 'pending') return null;
  const chain = chainOf(r);
  const done = (r.approvals || []).length;
  return done < chain.length ? chain[done] : null;
}

function showReviewBtn(r) {
  // ขั้นแรกของสายต้องเป็นผู้ตรวจสอบ (❶) ถึงจะมีปุ่ม "▭ ตรวจสอบ"
  return r.status === 'pending' && !r.reviewed && chainOf(r)[0] === 1 && myLevels(r).includes(1);
}
/** ปุ่มอนุมัติขั้นถัดไป — โชว์เฉพาะขั้นที่กำลังรอคนนี้อยู่จริงตามสาย */
function showApproveBtn(r, level) {
  return nextLevelOf(r) === level && myLevels(r).includes(level);
}
/** ปุ่มลบของเจ้าของ: ได้ถ้ายังไม่อนุมัติขั้นต้น */
function showOwnerDelete(r) {
  return isOwner(r) && r.status !== 'approved' && !level2Approved(r);
}
function showCancelRequest(r) {
  return (isOwner(r) || Auth.isAdmin()) && r.status === 'approved' && r.cancel_status !== 'cancel_requested';
}
function showCancelConfirm(r) {
  return r.cancel_status === 'cancel_requested' && (Auth.isAdmin() || myLevels(r).includes(1));
}

/* ---------- หน้าต่าง ---------- */
const detail = ref(null);
const review = ref(null);
const noteFor = ref(null);
const formOpen = ref(false);
const editTarget = ref(null);

function openDetail(r) { detail.value = r; }
function openReview(r) { review.value = r; }
function openForm() { editTarget.value = null; formOpen.value = true; }
function openEdit(r) { editTarget.value = r; formOpen.value = true; }

/**
 * หลังมีการเปลี่ยนแปลง (ตรวจสอบแล้ว / อนุมัติ / บันทึกฟอร์ม)
 *
 * @param {object|null} payload  { id, row } จาก dialog · ถ้ามี → อัปเดตเฉพาะแถวนั้น
 *                                ถ้าไม่มี (เช่น บันทึกฟอร์มที่เปลี่ยนหลายคอลัมน์) → โหลดใหม่ทั้งตาราง
 */
async function afterChange(payload) {
  const id = payload && payload.id;
  const row = payload && payload.row;
  if (id && row && applyRow(rows.value, id, { row }, null)) {
    // อนุมัติ/ตรวจสอบแล้ว → ตัวเลขบนแท็บต้องลดลงทันที
    loadTabBadges();
    return;
  }
  await load();
  loadTabBadges();
}

/* ---------- ตัวเลขแจ้งเตือนบนแท็บ (ผู้ใช้สั่ง 11 พ.ย. 2569) ----------
 * ใช้ตัวเลขชุดเดียวกับป้ายวงกลมสีแดงบนการ์ดเมนูหน้าแรก (approve.leave_tabs)
 *   → ผู้ใช้เห็นจำนวนรายการที่รออนุมัติได้ทันทีตอนอยู่ในหน้า โดยไม่ต้องกลับหน้าแรก
 */
const tabBadges = ref({});

async function loadTabBadges() {
  try {
    const d = await api.get('/my-pending');
    tabBadges.value = (d && d.approve && d.approve.leave_tabs) || {};
  } catch {
    tabBadges.value = {};
  }
}

/** จำนวนของแท็บนั้น (0 = ไม่แสดงป้าย) */
function tabBadge(key) {
  return Number(tabBadges.value[key]) || 0;
}

/** เกิน 99 แสดง 99+ (เหมือนป้ายบนการ์ดเมนูหน้าแรก) */
function tabBadgeText(n) {
  return n > 99 ? '99+' : String(n);
}

/* ---------- ตัดสิน ---------- */
/**
 * ตำแหน่งที่จะลงนามตอนอนุมัติ — ใช้ตัวช่วยกลาง `approvePositionOptions()`
 *   · ผอ.สพป. → ตำแหน่งจริง / ปฏิบัติราชการแทน เลขาธิการคณะกรรมการการศึกษาขั้นพื้นฐาน
 *   · รอง ผอ.สพป. → 3 ตัวเลือก (ตำแหน่งจริง / รักษาราชการแทน / ปฏิบัติราชการแทน)
 *   · อื่น ๆ → ตำแหน่งจริง + 3 ตัวเลือกของรอง ผอ.สพป. (ผู้ใช้สั่ง 12 พ.ย. 2569)
 */
const posOptions = computed(() => approvePositionOptions(Auth.user?.position));

async function decide(r, action, customLabel) {
  // ผู้อนุมัติขั้นต้น → เปิดหน้าความเห็นก่อน
  if (action === 'approve' && customLabel === 'อนุมัติขั้นต้น') {
    noteFor.value = r;
    return;
  }
  const label = customLabel || (action === 'approve' ? 'อนุมัติ' : 'ไม่อนุมัติ');
  /*
   * ผู้ใช้สั่ง 10 พ.ย. 2569: ตอนอนุมัติ (หน้าต่าง "ยืนยันการดำเนินการ")
   *   ต้องมีส่วน "กรุณาเลือกตำแหน่งที่จะอนุมัติ/อนุญาต" เหมือนหน้าอนุมัติไปราชการ
   */
  let posEl = null;
  let extraBody = null;
  if (action === 'approve') {
    posEl = UI.h('select', { id: 'lv-approve-position', style: { width: '100%', marginTop: '8px' } },
      ...posOptions.value.map((p) => UI.h('option', { value: p }, p)));
    extraBody = UI.h('div', {},
      UI.h('div', { style: { marginTop: '10px', fontWeight: '700' } }, 'กรุณาเลือกตำแหน่งที่จะอนุมัติ/อนุญาต'),
      posEl);
  }
  const out = await UI.confirm(`ต้องการ${label}คำขอลา ${r.leave_type} ของ ${UI.personName(r)} ใช่หรือไม่?`, {
    okText: label,
    danger: action !== 'approve',
    body: extraBody || undefined,
    onConfirm: () => (posEl ? { position: posEl.value } : true),
  });
  if (!out) return;
  const position = out && typeof out === 'object' ? (out.position || '') : '';
  try {
    const res = await api.put(`/leaves/${r.id}/${action}`, position ? { position } : {});
    UI.toast(res.message);
    // อัปเดตเฉพาะแถวนี้ ตารางไม่หายไปรีโหลดทั้งหน้า
    applyRow(rows.value, r.id, res, load);
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

async function sendApproveNote(payload) {
  const r = noteFor.value;
  noteFor.value = null;
  if (!r) return;
  // รองรับทั้งแบบเดิม (string) และแบบใหม่ { note, position, chosen_level3_id }
  const note = typeof payload === 'string' ? payload : (payload && payload.note) || '';
  const position = payload && typeof payload === 'object' ? (payload.position || '') : '';
  const chosenLevel3Id = payload && typeof payload === 'object' ? Number(payload.chosen_level3_id) || 0 : 0;
  try {
    const body = { note };
    // บันทึกตำแหน่งที่เลือกไว้ใน approval_data (ทั้งสาย สพป. และสถานศึกษา)
    if (position) body.position = position;
    // ผู้อนุมัติขั้นต้นเลือกผู้อนุมัติขั้นสุดท้ายของคำขอใบนี้
    if (chosenLevel3Id) body.chosen_level3_id = chosenLevel3Id;
    const res = await api.put(`/leaves/${r.id}/approve`, body);
    UI.toast(res.message);
    applyRow(rows.value, r.id, res, load);
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

async function remove(r) {
  const ok = await UI.confirm('ต้องการลบรายการคำขอนี้ใช่หรือไม่?', { danger: true, okText: 'ลบ' });
  if (!ok) return;
  try {
    const res = await api.del('/leaves/' + r.id);
    UI.toast(res.message);
    if (!removeRow(rows.value, r.id)) load();
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/* ---------- ขอยกเลิกวันลา ---------- */
async function requestCancel(r) {
  const ok = await UI.confirm(
    `ต้องการขอยกเลิกวันลา ${r.leave_type} ${UI.date(r.date_from)} ถึง ${UI.date(r.date_to)} (${r.days || 1} วัน) ใช่หรือไม่?\nระบบจะส่งเรื่องไปยังผู้ตรวจสอบพิจารณา`,
    { okText: '↺ ขอยกเลิกวันลา' },
  );
  if (!ok) return;
  try {
    const res = await api.post(`/leaves/${r.id}/cancel-request`, {});
    UI.toast(res.message);
    applyRow(rows.value, r.id, res, load);
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

async function confirmCancel(r) {
  const ok = await UI.confirm(
    `ต้องการยกเลิกวันลา ${r.leave_type} ของ ${UI.personName(r)}\n${UI.date(r.date_from)} ถึง ${UI.date(r.date_to)} (${r.days || 1} วัน) ใช่หรือไม่?\nเมื่อยืนยัน รายการวันลานี้จะถูกลบและสถิติการลาจะคำนวณใหม่ทันที`,
    { okText: '↺ ยกเลิกวันลา', danger: true },
  );
  if (!ok) return;
  try {
    const res = await api.put(`/leaves/${r.id}/cancel-confirm`, {});
    UI.toast(res.message);
    // ยืนยันยกเลิกแล้ว = รายการถูกลบออกจากระบบ เอาออกจากตารางทันที
    if (!removeRow(rows.value, r.id)) load();
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

/* ---------- ป้ายสถานะ ---------- */
function statusPill(r) {
  if (r.status === 'pending' && !r.reviewed) return { text: '◷ รอตรวจสอบ', bg: '#fef3c7', color: '#92400e' };
  return null;
}
</script>

<template>
  <div class="page-head">
    <div>
      <div class="page-title"><span class="pi">☀</span>ขออนุญาตลา</div>
      <div class="page-desc">ยื่นคำขอลา รอผู้ดูแลระบบอนุมัติ</div>
    </div>
  </div>

  <!-- ---------- เมนูย่อย ---------- -->
  <div class="toolbar" style="justify-content: flex-start">
    <div class="seg" style="flex-wrap: wrap">
      <button
        v-for="g in groups"
        :key="g.key"
        class="seg-btn"
        :class="{ active: current === g.key }"
        :title="g.short"
        @click="setTab(g.key)"
      >
        {{ g.label }}
        <!-- ป้ายแจ้งเตือนแบบเดียวกับบนการ์ดเมนูหน้าแรก (ผู้ใช้สั่ง 11 พ.ย. 2569) -->
        <span
          v-if="tabBadge(g.key)"
          class="tab-badge"
          :title="'มี ' + tabBadge(g.key) + ' รายการที่รอคุณอนุมัติ/ตรวจสอบ'"
        >{{ tabBadgeText(tabBadge(g.key)) }}</span>
      </button>
    </div>
  </div>

  <!-- ---------- ปุ่มยื่นคำขอ + ตัวกรอง ---------- -->
  <div v-if="!hideSubmitRow" class="toolbar" style="justify-content: flex-start; margin-top: -4px">
    <button class="btn btn-primary" @click="openForm">{{ submitBtn }}</button>
  </div>

  <div
    v-if="!hideFilterRow"
    class="filter-row"
    style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center"
  >
    <button
      v-if="canSeeAll"
      id="lv-all-btn"
      class="btn"
      :class="{ active: !myOnly }"
      @click="myOnly = false"
    >
      ขออนุญาตลาทั้งหมด
    </button>
    <button id="lv-my-btn" class="btn" :class="{ active: myOnly }" @click="myOnly = true">
      ขออนุญาตลาของฉัน
    </button>

    <select v-if="showFy" id="lv-year" v-model="fy">
      <option value="">ทุกปีงบประมาณ</option>
      <option v-for="y in fyOptions" :key="y" :value="String(y)">ปีงบประมาณ {{ y }}</option>
    </select>

    <select id="lv-round" v-model="round" :style="{ display: fy ? '' : 'none' }">
      <option v-for="o in roundOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
    </select>

    <select id="lv-status" v-model="status">
      <option value="">ทุกสถานะ</option>
      <option value="pending">รออนุมัติ</option>
      <option value="approved">อนุมัติแล้ว</option>
      <option value="rejected">ไม่อนุมัติ</option>
      <option value="cancelled">ยกเลิก</option>
    </select>
  </div>

  <!-- ---------- เนื้อหา ---------- -->
  <div class="card">
    <!-- ---------- รายการคำขอลา ---------- -->
    <template v-if="!HIDE_FILTERS.includes(current) && !STATS_TABS.includes(current)">
      <div class="card-title">
        ▭ {{ (LEAVE_GROUPS.find((g) => g.key === current) || {}).label || 'รายการขอลา' }}
        ({{ rows.length }} รายการ)
      </div>

      <!-- เลขหน้า (ด้านบนขวา · หน้าละ 25 รายการ · หน้า 1 = รายการแรก · หน้าสุดท้าย = ล่าสุด) -->
      <Pagination :total="rows.length" :per-page="PER_PAGE" :page="curPage" @update:page="page = $event" />

      <div v-if="loading" class="center-load"><span class="spin"></span> กำลังโหลดข้อมูล...</div>
      <div v-else-if="loadError" class="empty-state"><span class="em">⚠️</span>{{ loadError }}</div>
      <div v-else-if="rows.length === 0" class="empty-state"><span class="em">☀</span>ยังไม่มีรายการ</div>

      <div v-else class="table-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th>เลขที่คำขอ</th>
              <th v-if="canSeeAll">ผู้ยื่นคำขอ</th>
              <th>ประเภทการลา</th>
              <th>วันลา</th>
              <th class="num">จำนวนวัน</th>
              <th>เหตุผล</th>
              <th>สถานะ</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in pagedRows" :key="r.id">
              <td>{{ r.leave_no || '-' }}</td>
              <td v-if="canSeeAll">
                <div>{{ UI.personName(r) }}</div>
                <div class="hint">{{ r.position || '' }}</div>
              </td>
              <td>
                <span
                  style="background: #eff6ff; color: #1d4ed8; padding: 3px 10px; border-radius: 999px; font-weight: 700; font-size: 12.5px"
                  >{{ r.leave_type }}</span
                >
              </td>
              <td>{{ UI.date(r.date_from) }} ถึง {{ UI.date(r.date_to) }}</td>
              <td class="num">{{ r.days }}</td>
              <td>
                <div style="max-width: 260px">{{ r.reason || '-' }}</div>
              </td>
              <td>
                <span
                  v-if="statusPill(r)"
                  :style="{
                    background: statusPill(r).bg,
                    color: statusPill(r).color,
                    padding: '3px 10px',
                    borderRadius: '999px',
                    fontWeight: 700,
                    fontSize: '12px',
                  }"
                  >◷ รอตรวจสอบ</span
                >
                <StatusBadge v-else :status="r.status" />
                <div
                  v-if="r.cancel_status === 'cancel_requested'"
                  class="cancel-request-blink"
                  style="margin-top: 4px; background: #ffedd5; color: #c2410c; padding: 2px 10px; border-radius: 999px; font-weight: 700; font-size: 11.5px"
                >
                  ↺ รอยกเลิกวันลา
                </div>
                <div style="cursor: pointer" title="ดูความคืบหน้าการอนุมัติ">
                  <ApprovalSteps :record="r" inline />
                </div>
              </td>
              <td>
                <div class="status-btns">
                  <button class="btn btn-xs btn-outline" @click="openDetail(r)">👁️</button>

                  <button
                    v-if="showReviewBtn(r)"
                    class="btn btn-xs btn-primary"
                    style="font-size: 12px; padding: 4px 10px; white-space: nowrap"
                    @click="openReview(r)"
                  >
                    ▭ ตรวจสอบ
                  </button>

                  <!--
                    ปุ่มอนุมัติ/ไม่อนุมัติ ยึด "สาย" ของคำขอนี้
                    สายมาจากที่ admin เลือกไว้รายคนในหน้า ⊛ เจ้าหน้าที่การลา
                      ตั้ง ❶+❷+❸ → ปุ่มอนุมัติขั้นต้น แล้วส่งต่อผู้อนุมัติ
                      ตั้ง ❶+❸     → ข้าม ❷ ขึ้นปุ่มอนุมัติ ❸ เลย
                      ตั้ง ❶        → ไม่มีปุ่มอนุมัติ (จบที่ตรวจสอบ)
                    ⚠️ เคยใช้ nextLevel = approvals.length + 1 แบบตายตัว
                       ทำให้คนที่ตั้ง 3 ขั้น กด "อนุมัติขั้นต้น" แล้วจบทันที ไม่ส่งต่อผู้อนุมัติ
                  -->
                  <template v-if="showApproveBtn(r, 2)">
                    <button class="btn btn-xs btn-primary" @click="decide(r, 'approve', 'อนุมัติขั้นต้น')">
                      ● อนุมัติขั้นต้น
                    </button>
                    <button class="btn btn-xs btn-outline danger-btn" @click="decide(r, 'reject')">
                      ✕ ไม่อนุมัติ
                    </button>
                  </template>

                  <template v-if="showApproveBtn(r, 3)">
                    <button class="btn btn-xs btn-primary" @click="decide(r, 'approve', 'อนุมัติ')">
                      ● อนุมัติ
                    </button>
                    <button class="btn btn-xs btn-outline danger-btn" @click="decide(r, 'reject')">
                      ✕ ไม่อนุมัติ
                    </button>
                  </template>

                  <!--
                    ⚠️ เคยมีปุ่มนี้สองปุ่มติดกัน ทำงานเหมือนกันเป๊ะ
                       · ปุ่มแรก  v-if="showOwnerDelete(r)"  → เจ้าของรายการ (ยังไม่อนุมัติขั้น 2)
                       · ปุ่มหลัง v-if="Auth.isAdmin()"      → ผู้ดูแลระบบ
                       ถ้าผู้ใช้เป็นเจ้าของและเป็น admin พร้อมกัน (เช่น admin ที่ยื่นลาเอง)
                       → ปุ่ม ✕ โผล่ 2 ปุ่ม ทำอย่างเดียวกัน

                       รวมเป็นปุ่มเดียวใช้เงื่อนไข OR → ไม่มีทางซ้ำ และยังครอบคลุมทั้งสองกรณี
                  -->
                  <button
                    v-if="showOwnerDelete(r) || Auth.isAdmin()"
                    class="btn btn-xs btn-outline danger-btn"
                    title="ลบรายการคำขอลา"
                    @click="remove(r)"
                  >
                    ✕
                  </button>

                  <button
                    v-if="showCancelRequest(r)"
                    class="btn btn-xs btn-warning"
                    style="font-size: 12px; padding: 4px 10px; white-space: nowrap"
                    title="ขอยกเลิกวันลา"
                    @click="requestCancel(r)"
                  >
                    ↺ ขอยกเลิกวันลา
                  </button>

                  <button
                    v-if="showCancelConfirm(r)"
                    class="btn btn-xs btn-primary"
                    style="font-size: 12px; padding: 4px 10px; white-space: nowrap"
                    title="ยืนยันยกเลิกวันลา (ลบรายการ)"
                    @click="confirmCancel(r)"
                  >
                    ↺ ยกเลิกวันลา
                  </button>

                  <button
                    v-if="Auth.isAdmin()"
                    class="btn btn-xs btn-outline"
                    title="แก้ไข"
                    @click="openEdit(r)"
                  >
                    ✎
                  </button>
                  <!-- ปุ่มลบอยู่ข้างบนแล้ว (รวมเงื่อนไขเจ้าของ + admin ไว้ปุ่มเดียว)
                       ถ้าใส่ซ้ำตรงนี้ ผู้ใช้ที่เป็นทั้งเจ้าของและ admin จะเห็นปุ่ม ✕ 2 ปุ่ม
                       แก้กันไว้ที่ scripts/check-dup-buttons.mjs -->
                </div>
              </td>
            </tr>
          </tbody>
        </table>

        <!-- หมายเหตุรายการ -->
        <div v-for="r in rows.filter((x) => x.note)" :key="'n' + r.id" class="hint" style="margin-top: 8px">
          หมายเหตุรายการ {{ r.leave_no }}: {{ r.note }}
        </div>
      </div>
    </template>

    <!-- ---------- วันลาพักผ่อนสะสม ---------- -->
    <LeaveBalance
      v-else-if="current === 'balance'"
      :can-edit="balancePerm.canEdit"
      :can-manage-staff="balancePerm.isAdmin"
      @changed="afterChange"
      @staff-updated="loadBalancePerm"
    />

    <!-- ---------- ตั้งค่าเจ้าหน้าที่การลา ---------- -->
    <LeaveApprovers
      v-else-if="current === 'settings-approver'"
      scope="office"
      @saved="afterChange"
    />
    <LeaveApprovers
      v-else-if="current === 'settings-approver-school'"
      scope="school"
      @saved="afterChange"
    />

    <!-- ---------- สถิติ ---------- -->
    <LeaveStats
      v-else-if="current === 'leave-stats'"
      kind="leave-stats"
      :year="fy"
      :round="round"
      @changed="afterChange"
    />
    <LeaveStats
      v-else-if="current === 'vac-stats'"
      kind="vac-stats"
      :year="fy"
      :round="round"
      @changed="afterChange"
    />
    <LeaveStats
      v-else-if="current === 'my-stats'"
      kind="my-stats"
      :year="fy"
      :round="round"
      @changed="afterChange"
    />
  </div>

  <!-- ---------- หน้าต่างย่อย ---------- -->
  <LeaveForm
    v-if="formOpen"
    :mode="formMode"
    :scope="current === 'general-school' ? 'school' : 'office'"
    :record="editTarget"
    @close="formOpen = false"
    @saved="afterChange"
  />

  <LeaveDoc v-if="detail" :record="detail" @close="detail = null" />

  <LeaveReview
    v-if="review"
    :record="review"
    :scope="current === 'general-school' ? 'school' : 'office'"
    @close="review = null"
    @done="afterChange"
  />

  <LeaveApproveNote
    v-if="noteFor"
    :record="noteFor"
    :scope="current === 'general-school' ? 'school' : 'office'"
    @close="noteFor = null"
    @confirm="sendApproveNote"
  />
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */

/*
 * ป้ายแจ้งเตือนบนแท็บ — ลอกหน้าตาจาก .menu-count ของการ์ดเมนูหน้าแรก
 * (แดง · ตัวอักษรขาว · ทรงแคปซูล) แต่เป็น inline ต่อจากชื่อแท็บ ไม่ลอยทับ
 */
.tab-badge {
  display: inline-grid;
  place-items: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  margin-left: 6px;
  border-radius: 999px;
  background: var(--danger);
  color: #fff;
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1;
  vertical-align: middle;
}
</style>
