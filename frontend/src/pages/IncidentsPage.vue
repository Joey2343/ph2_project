<script setup>
/**
 * IncidentsPage — เมนู "แจ้งเหตุ" (ผู้ใช้สั่ง 30 พ.ย. 2569)
 *
 * แท็บ "รายการแจ้งเหตุ" + ปุ่ม "แจ้งเหตุ" และ "กำหนดเจ้าหน้าที่"
 *   · ผู้ใช้ที่ล็อกอินทุกคนแจ้งเหตุได้ (ข้อมูลเก็บในตาราง disasters เดิม)
 *   · เจ้าของ/ผู้ดูแลระบบ/เจ้าหน้าที่ที่ได้รับมอบหมาย แก้ไขได้
 *   · เปลี่ยนสถานะได้เฉพาะ admin + เจ้าหน้าที่ที่ได้รับมอบหมาย
 */
import { ref, computed, onMounted, watch } from 'vue';
import api from '../api/client.js';
import { UI } from '../ui/ui.js';
import { Auth } from '../stores/auth.js';
import AppModal from '../components/ui/AppModal.vue';
import Pagination from '../components/ui/Pagination.vue';
import IncidentFormModal from '../components/ui/IncidentFormModal.vue';
import IncidentStaffModal from '../components/ui/IncidentStaffModal.vue';
import IncidentManageModal from '../components/ui/IncidentManageModal.vue';

const loading = ref(true);
const error = ref('');
const incidents = ref([]);
const canManage = ref(false);

const curYear = new Date().getFullYear() + 543;
const yearFilter = ref(String(curYear));
const statusFilter = ref('');

/* ---------- แท็บ ---------- */
const TABS = [{ key: 'list', label: 'รายการแจ้งเหตุ' }];
const tab = ref('list');

/* ---------- ตัวช่วยแสดงผล ---------- */
const STATUS_META = {
  reported: { label: 'แจ้งเหตุ', bg: '#fee2e2', color: '#b91c1c' },
  in_progress: { label: 'กำลังดำเนินการ', bg: '#fef3c7', color: '#b45309' },
  done: { label: 'เสร็จสิ้น', bg: '#dcfce7', color: '#15803d' },
};
function statusMeta(s) {
  return STATUS_META[s] || { label: s || '-', bg: '#e5e7eb', color: '#374151' };
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const qs = [];
    if (yearFilter.value) qs.push('year=' + yearFilter.value);
    if (statusFilter.value) qs.push('status=' + encodeURIComponent(statusFilter.value));
    const data = await api.get('/incidents' + (qs.length ? '?' + qs.join('&') : ''));
    incidents.value = data.incidents || [];
    canManage.value = !!data.canManage;
  } catch (e) {
    error.value = e.message;
    incidents.value = [];
  } finally {
    loading.value = false;
  }
}

watch([yearFilter, statusFilter], load);
onMounted(load);

/* ---------- แบ่งหน้า 25 รายการ ---------- */
const PER_PAGE = 25;
const page = ref(1);
const pageCount = computed(() => Math.max(1, Math.ceil(incidents.value.length / PER_PAGE)));
const curPage = computed(() => Math.min(page.value, pageCount.value));
const pagedRows = computed(() => {
  const start = (curPage.value - 1) * PER_PAGE;
  return incidents.value.slice(start, start + PER_PAGE);
});

/* ---------- สิทธิ์ต่อแถว ---------- */
const myId = computed(() => Number(Auth.user?.id) || 0);
function canEditRow(r) {
  return canManage.value || Number(r.user_id) === myId.value;
}
function canDeleteRow(r) {
  return Auth.isAdmin() || Number(r.user_id) === myId.value;
}
/**
 * เห็นปุ่มดูรายละเอียด (👁️) หรือไม่ — ผู้ใช้สั่ง 30 พ.ย. 2569
 *   เห็นเฉพาะเจ้าของเรื่อง · admin · เจ้าหน้าที่ที่ได้รับมอบหมาย (canManage)
 */
function canViewRow(r) {
  return canManage.value || Number(r.user_id) === myId.value;
}

/* ---------- หน้าต่าง ---------- */
const formOpen = ref(false);
const editTarget = ref(null);
const viewOpen = ref(false);
const viewing = ref(null);
const staffOpen = ref(false);
/** หน้าต่างบริหารจัดการ (เปลี่ยนสถานะ) — เฉพาะเจ้าหน้าที่ที่ได้รับมอบหมาย/admin */
const manageOpen = ref(false);
const manageTarget = ref(null);

function openCreate() {
  editTarget.value = null;
  formOpen.value = true;
}
function openEdit(r) {
  editTarget.value = r;
  formOpen.value = true;
}
function openView(r) {
  viewing.value = r;
  viewOpen.value = true;
}
/** เปิดหน้าต่าง "บริหารจัดการรายการแจ้งเหตุ" (เปลี่ยนสถานะ) */
function openManage(r) {
  manageTarget.value = r;
  manageOpen.value = true;
}

async function remove(r) {
  const yes = await UI.confirm('ต้องการลบรายการแจ้งเหตุนี้ใช่หรือไม่?', { danger: true, okText: 'ลบ' });
  if (!yes) return;
  try {
    const res = await api.del('/incidents/' + r.id);
    UI.toast(res.message);
    await load();
  } catch (e) {
    UI.toast(e.message, 'error');
  }
}

function afterSaved() {
  load();
}
</script>

<template>
  <div class="page-head">
    <div>
      <div class="page-title"><span class="pi">⚠</span>แจ้งเหตุ</div>
      <div class="page-desc">แจ้งเหตุและติดตามการดำเนินการ</div>
    </div>
  </div>

  <!--
    ปุ่มแจ้งเหตุ + กำหนดเจ้าหน้าที่ — ผู้ใช้สั่ง 30 พ.ย. 2569: ย้ายออกมานอกแท็บ
    (แสดงตลอด ไม่ขึ้นกับแท็บที่เปิดอยู่) · ปุ่ม "แจ้งเหตุ" เป็นสีแดงกระพริบ
  -->
  <div class="toolbar" style="margin-bottom: 8px">
    <button id="inc-create" class="btn incident-blink" @click="openCreate">⚠ แจ้งเหตุ</button>
    <!-- ปุ่มกำหนดเจ้าหน้าที่: เห็นเฉพาะผู้ดูแลระบบ (ผู้ใช้สั่ง 30 พ.ย. 2569) -->
    <button v-if="Auth.isAdmin()" id="inc-staff" class="btn btn-outline" @click="staffOpen = true">
      👤 กำหนดเจ้าหน้าที่
    </button>
  </div>

  <!-- ---------- แท็บ ---------- -->
  <div class="tabs" style="margin-bottom: 10px">
    <button
      v-for="t in TABS"
      :key="t.key"
      class="seg-btn"
      :class="{ active: tab === t.key }"
      @click="tab = t.key"
    >
      {{ t.label }}
    </button>
  </div>

  <template v-if="tab === 'list'">
    <div class="toolbar">
      <select id="inc-year" v-model="yearFilter" style="width: fit-content">
        <option :value="String(curYear)">{{ curYear }}</option>
        <option :value="String(curYear - 1)">{{ curYear - 1 }}</option>
        <option value="">ทุกปี</option>
      </select>
      <select id="inc-filter-status" v-model="statusFilter" style="width: fit-content">
        <option value="">ทุกสถานะ</option>
        <option value="reported">แจ้งเหตุ</option>
        <option value="in_progress">กำลังดำเนินการ</option>
        <option value="done">เสร็จสิ้น</option>
      </select>
    </div>

    <div class="card">
      <div v-if="loading" class="center-load"><span class="spin"></span> กำลังโหลดข้อมูล...</div>
      <div v-else-if="error" class="empty-state"><span class="em">⚠️</span>{{ error }}</div>
      <div v-else-if="incidents.length === 0" class="empty-state">
        <span class="em">⚠</span>ยังไม่มีรายการแจ้งเหตุ
      </div>

      <template v-else>
        <div class="card-title">▭ รายการแจ้งเหตุ ({{ incidents.length }} รายการ)</div>
        <Pagination :total="incidents.length" :per-page="PER_PAGE" :page="curPage" @update:page="page = $event" />
        <div class="table-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>วันที่เกิดเหตุ</th>
                <th>ประเภท</th>
                <th>เรื่อง</th>
                <th>สถานที่ / อำเภอ</th>
                <th>ผู้แจ้ง</th>
                <th>สถานะ</th>
                <th>จัดการ</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in pagedRows" :key="r.id">
                <td class="nowrap">{{ UI.date(r.date) }}{{ r.time ? ' · ' + r.time : '' }}</td>
                <td>{{ r.type }}</td>
                <td>
                  {{ r.title }}
                  <div v-if="r.damage" class="hint" style="margin-top: 4px">ความเสียหาย: {{ r.damage }}</div>
                </td>
                <td>
                  {{ r.location || '-' }}
                  <div v-if="r.district" class="hint">{{ r.district }}</div>
                </td>
                <td>{{ r.reporter_name || '-' }}</td>
                <td>
                  <span
                    class="status-pill"
                    :style="{
                      background: statusMeta(r.status).bg,
                      color: statusMeta(r.status).color,
                      padding: '3px 10px',
                      borderRadius: '999px',
                      fontWeight: 700,
                      fontSize: '12.5px',
                      whiteSpace: 'nowrap',
                    }"
                  >
                    {{ statusMeta(r.status).label }}
                  </span>
                </td>
                <td>
                  <div class="status-btns">
                    <!-- ปุ่มดูรายละเอียด: เห็นเฉพาะเจ้าของเรื่อง · admin · เจ้าหน้าที่ที่ได้รับมอบหมาย
                         (ผู้ใช้สั่ง 30 พ.ย. 2569 — คนอื่นไม่เห็น) -->
                    <button
                      v-if="canViewRow(r)"
                      class="btn btn-xs btn-outline"
                      title="ดูรายละเอียด"
                      @click="openView(r)"
                    >
                      👁️
                    </button>
                    <!-- เจ้าหน้าที่ที่ได้รับมอบหมาย/ผู้ดูแลระบบ: บริหารจัดการ (เปลี่ยนสถานะ)
                         ผู้ใช้สั่ง 30 พ.ย. 2569 -->
                    <button
                      v-if="canManage"
                      class="btn btn-xs btn-primary"
                      :id="'inc-manage-' + r.id"
                      title="บริหารจัดการรายการแจ้งเหตุ"
                      @click="openManage(r)"
                    >
                      ดำเนินการ
                    </button>
                    <button
                      v-if="canEditRow(r)"
                      class="btn btn-xs btn-outline"
                      title="แก้ไข"
                      @click="openEdit(r)"
                    >
                      ✎
                    </button>
                    <button
                      v-if="canDeleteRow(r)"
                      class="btn btn-xs btn-outline danger-btn"
                      title="ลบ"
                      @click="remove(r)"
                    >
                      ✕
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </div>
  </template>

  <!-- ---------- หน้าต่างรายละเอียด ---------- -->
  <AppModal v-if="viewOpen" title="⚠ รายละเอียดการแจ้งเหตุ" size="lg" @close="viewOpen = false">
    <div v-if="viewing" class="form-grid">
      <div class="form-group">
        <label>วันที่เกิดเหตุ</label>
        <div>{{ UI.date(viewing.date) }}{{ viewing.time ? ' · ' + viewing.time : '' }}</div>
      </div>
      <div class="form-group">
        <label>ประเภท</label>
        <div>{{ viewing.type || '-' }}</div>
      </div>
      <div class="form-group full">
        <label>เรื่อง</label>
        <div>{{ viewing.title || '-' }}</div>
      </div>
      <div class="form-group">
        <label>สถานที่</label>
        <div>{{ viewing.location || '-' }}</div>
      </div>
      <div class="form-group">
        <label>อำเภอ</label>
        <div>{{ viewing.district || '-' }}</div>
      </div>
      <div class="form-group">
        <label>ผู้แจ้ง</label>
        <div>{{ viewing.reporter_name || '-' }}</div>
      </div>
      <div class="form-group">
        <label>สถานะ</label>
        <div>{{ statusMeta(viewing.status).label }}</div>
      </div>
      <div class="form-group full">
        <label>รายละเอียด</label>
        <div style="white-space: pre-wrap">{{ viewing.detail || '-' }}</div>
      </div>
      <div class="form-group full">
        <label>ความเสียหาย / ความช่วยเหลือที่ต้องการ</label>
        <div style="white-space: pre-wrap">{{ viewing.damage || '-' }}</div>
      </div>
    </div>
    <template #footer>
      <button class="btn btn-outline" @click="viewOpen = false">ปิด</button>
    </template>
  </AppModal>

  <!-- ---------- ฟอร์มแจ้งเหตุ ---------- -->
  <IncidentFormModal
    v-if="formOpen"
    :record="editTarget"
    :can-manage="canManage"
    @close="formOpen = false"
    @saved="afterSaved"
  />

  <!-- ---------- กำหนดเจ้าหน้าที่ ---------- -->
  <IncidentStaffModal v-if="staffOpen" @close="staffOpen = false" @saved="load" />

  <!-- ---------- บริหารจัดการ (เปลี่ยนสถานะ) ---------- -->
  <IncidentManageModal
    v-if="manageOpen"
    :record="manageTarget"
    @close="manageOpen = false"
    @saved="load"
  />
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */

/*
 * ปุ่ม "แจ้งเหตุ" — สีแดงกระพริบ (ผู้ใช้สั่ง 30 พ.ย. 2569)
 *   ใช้ animation ของ component เอง (ห้ามแก้ theme.css)
 *   กระพริบด้วยสี/เงา ไม่ลด opacity ทั้งปุ่ม เพื่อให้ตัวหนังสืออ่านได้ตลอด
 */
.incident-blink {
  background: #dc2626;
  border: 1px solid #dc2626;
  color: #fff;
  font-weight: 700;
  animation: incident-blink 1.1s ease-in-out infinite;
}
.incident-blink:hover {
  background: #b91c1c;
  border-color: #b91c1c;
}
@keyframes incident-blink {
  0%,
  100% {
    background: #dc2626;
    box-shadow: 0 0 0 0 rgba(220, 38, 38, 0.55);
  }
  50% {
    background: #f87171;
    box-shadow: 0 0 0 7px rgba(220, 38, 38, 0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .incident-blink {
    animation: none;
  }
}
</style>
