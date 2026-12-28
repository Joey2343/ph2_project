<script setup>
/**
 * HolidayAdminPanel — หน้าจัดการ "วันหยุดราชการ" สำหรับ admin (ผู้ใช้สั่ง 28 ธ.ค. 2569)
 *
 *   · แสดงปฏิทินรายปี พ.ศ. (12 เดือน)
 *   · วันเสาร์–อาทิตย์แสดงเป็นวันหยุดปกติอัตโนมัติ (ไม่ต้องเพิ่ม)
 *   · admin คลิกวันที่ต้องการ (จ–ศ) เพื่อเพิ่ม/แก้ไข/ลบวันหยุดพร้อมชื่อวันหยุด
 *   · เมื่อกำหนดวันหยุด ระบบจะไม่ส่งข้อความเตือนลงเวลาในวันนั้น (clock-reminder)
 *     และไม่แสดง "ไม่ได้ลงชื่อปฏิบัติงาน" ในวันนั้น
 */
import { ref, computed, onMounted } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import AppModal from './AppModal.vue';

const WEEKDAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const MONTH_NAMES = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

const pad2 = (n) => String(n).padStart(2, '0');
function localISO(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

const currentBE = new Date().getFullYear() + 543;
const year = ref(currentBE);
const holidays = ref([]);
const loading = ref(true);
const error = ref('');
const saving = ref(false);
const todayISO = localISO(new Date());

const modalOpen = ref(false);
const form = ref({ id: null, date: '', name: '' });

const yearOptions = computed(() => {
  const list = [];
  for (let y = currentBE + 2; y >= currentBE - 5; y--) list.push(y);
  if (!list.includes(year.value)) {
    list.push(year.value);
    list.sort((a, b) => b - a);
  }
  return list;
});

const holidayByDate = computed(() => {
  const map = {};
  for (const h of holidays.value) map[h.date] = h;
  return map;
});

/** วันเสาร์–อาทิตย์จากวันที่ ISO (YYYY-MM-DD) */
function isWeekendISO(iso) {
  const parts = String(iso || '').split('-').map(Number);
  if (parts.length !== 3) return false;
  const dow = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
  return dow === 0 || dow === 6;
}

/**
 * สรุปจำนวนวันของปีที่เลือก (ผู้ใช้สั่ง 28 ธ.ค. 2569)
 *   · วันทำการ = วันจันทร์–ศุกร์ ที่ไม่ใช่ "วันหยุดราชการ" ที่ admin กำหนด
 *   · วันหยุดราชการ = จำนวนวันหยุดที่ admin กำหนดเพิ่ม (ไม่รวมเสาร์–อาทิตย์)
 *   · เสาร์–อาทิตย์ = วันหยุดปกติของปีนั้น
 */
const yearStats = computed(() => {
  const ceYear = Number(year.value) - 543;
  let weekdays = 0;
  let weekends = 0;
  for (let m = 0; m < 12; m++) {
    const lastDay = new Date(ceYear, m + 1, 0).getDate();
    for (let d = 1; d <= lastDay; d++) {
      const dow = new Date(ceYear, m, d).getDay();
      if (dow === 0 || dow === 6) weekends += 1;
      else weekdays += 1;
    }
  }
  const prefix = `${ceYear}-`;
  const publicHolidays = holidays.value.filter(
    (h) => String(h.date || '').startsWith(prefix) && !isWeekendISO(h.date),
  ).length;
  return {
    workingDays: Math.max(0, weekdays - publicHolidays),
    publicHolidays,
    weekends,
  };
});

const months = computed(() => {
  const ceYear = Number(year.value) - 543;
  const out = [];
  for (let m = 0; m < 12; m++) {
    const firstDow = new Date(ceYear, m, 1).getDay();
    const lastDay = new Date(ceYear, m + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDow; i++) cells.push({ key: `e${m}-${i}`, day: 0 });
    for (let d = 1; d <= lastDay; d++) {
      const iso = `${ceYear}-${pad2(m + 1)}-${pad2(d)}`;
      const dow = new Date(ceYear, m, d).getDay();
      const isWeekend = dow === 0 || dow === 6;
      const holiday = holidayByDate.value[iso] || null;
      cells.push({
        key: iso,
        day: d,
        iso,
        isWeekend,
        holiday,
        isToday: iso === todayISO,
        title: holiday ? holiday.name : isWeekend ? 'วันหยุดสุดสัปดาห์' : 'คลิกเพื่อกำหนดวันหยุดราชการ',
      });
    }
    while (cells.length % 7 !== 0) cells.push({ key: `e${m}-${cells.length}`, day: 0 });
    out.push({ month: m + 1, label: `${MONTH_NAMES[m]} ${year.value}`, cells });
  }
  return out;
});

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const r = await api.get('/holidays?year=' + year.value);
    holidays.value = r.holidays || [];
  } catch (e) {
    error.value = e.message || 'โหลดรายการวันหยุดไม่สำเร็จ';
    holidays.value = [];
  } finally {
    loading.value = false;
  }
}

function changeYear(y) {
  year.value = Number(y);
  load();
}

function openDay(c) {
  if (!c || !c.day) return;
  if (c.isWeekend) {
    UI.toast('วันเสาร์–อาทิตย์เป็นวันหยุดปกติอยู่แล้ว', 'warning');
    return;
  }
  if (c.holiday) {
    form.value = { id: c.holiday.id, date: c.date || c.iso, name: c.holiday.name };
  } else {
    form.value = { id: null, date: c.iso, name: '' };
  }
  modalOpen.value = true;
}

function openEdit(h) {
  form.value = { id: h.id, date: h.date, name: h.name };
  modalOpen.value = true;
}

async function saveHoliday() {
  if (saving.value) return;
  const name = String(form.value.name || '').trim();
  if (!name) {
    UI.toast('กรุณากรอกชื่อวันหยุด', 'error');
    return;
  }
  saving.value = true;
  try {
    let res;
    if (form.value.id) res = await api.put('/holidays/' + form.value.id, { name });
    else res = await api.post('/holidays', { date: form.value.date, name });
    UI.toast(res.message || 'บันทึกวันหยุดราชการเรียบร้อย');
    modalOpen.value = false;
    await load();
  } catch (e) {
    UI.toast(e.message || 'บันทึกไม่สำเร็จ', 'error');
  } finally {
    saving.value = false;
  }
}

async function removeHoliday(h) {
  if (!h || !h.id) return;
  const ok = await UI.confirm(
    `ต้องการลบวันหยุด "${h.name}" วันที่ ${UI.thaiDate(h.date)} ใช่หรือไม่?`,
    { okText: 'ลบวันหยุด', danger: true },
  );
  if (!ok) return;
  saving.value = true;
  try {
    const res = await api.del('/holidays/' + h.id);
    UI.toast(res.message || 'ลบวันหยุดราชการเรียบร้อย');
    modalOpen.value = false;
    await load();
  } catch (e) {
    UI.toast(e.message || 'ลบไม่สำเร็จ', 'error');
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="card holiday-admin">
    <div class="card-title">🎌 วันหยุดราชการ</div>
    <p class="hint" style="margin-bottom: 12px">
      วันเสาร์–อาทิตย์เป็นวันหยุดปกติอยู่แล้ว · admin สามารถกำหนดวันหยุดเพิ่มพร้อมชื่อวันหยุดได้
      เมื่อกำหนดเป็นวันหยุด ระบบจะไม่ส่งข้อความเตือนลงเวลาในวันนั้น และไม่แสดงว่า "ไม่ได้ลงชื่อปฏิบัติงาน"
    </p>

    <div class="holiday-toolbar">
      <button class="btn btn-outline btn-sm" :disabled="loading" @click="changeYear(year - 1)">‹ ปีก่อนหน้า</button>
      <select id="holiday-year" :value="year" style="width: fit-content; font-weight: 700" @change="changeYear($event.target.value)">
        <option v-for="y in yearOptions" :key="y" :value="y">ปี พ.ศ. {{ y }}</option>
      </select>
      <button class="btn btn-outline btn-sm" :disabled="loading" @click="changeYear(year + 1)">ปีถัดไป ›</button>
      <span class="holiday-legend">
        <span class="lg-item"><span class="lg-box weekend"></span> เสาร์–อาทิตย์ (หยุดปกติ)</span>
        <span class="lg-item"><span class="lg-box holiday"></span> วันหยุดราชการ</span>
        <span class="lg-item"><span class="lg-box today"></span> วันนี้</span>
      </span>
    </div>

    <div v-if="loading" class="center-load"><span class="spin"></span> กำลังโหลดปฏิทิน...</div>
    <div v-else-if="error" class="empty-state"><span class="em">⚠️</span>{{ error }}</div>

    <template v-else>
      <!-- สรุปจำนวนวันของปีที่เลือก (อัปเดตทันทีเมื่อเพิ่ม/ลบวันหยุด) -->
      <div id="holiday-summary" class="holiday-summary">
        <div class="hs-card hs-work">
          <div class="hs-label">วันทำการ</div>
          <div class="hs-num">{{ yearStats.workingDays }}</div>
          <div class="hs-sub">วัน (จ–ศ ที่ไม่ใช่วันหยุดราชการ)</div>
        </div>
        <div class="hs-card hs-holiday">
          <div class="hs-label">วันหยุดราชการ</div>
          <div class="hs-num">{{ yearStats.publicHolidays }}</div>
          <div class="hs-sub">วันที่ admin กำหนดเพิ่ม</div>
        </div>
        <div class="hs-card hs-weekend">
          <div class="hs-label">เสาร์–อาทิตย์</div>
          <div class="hs-num">{{ yearStats.weekends }}</div>
          <div class="hs-sub">วันหยุดปกติ</div>
        </div>
      </div>

      <div class="holiday-months">
        <div v-for="m in months" :key="m.month" class="holiday-month">
          <div class="month-title">{{ m.label }}</div>
          <div class="day-head">
            <span v-for="w in WEEKDAYS" :key="w">{{ w }}</span>
          </div>
          <div class="day-grid">
            <button
              v-for="c in m.cells"
              :key="c.key"
              type="button"
              class="day-cell"
              :class="{ empty: !c.day, weekend: c.isWeekend, holiday: !!c.holiday, today: c.isToday }"
              :disabled="!c.day"
              :title="c.title"
              :data-date="c.iso || undefined"
              @click="openDay(c)"
            >
              <template v-if="c.day">
                <span class="day-num">{{ c.day }}</span>
                <span v-if="c.holiday" class="day-name">{{ c.holiday.name }}</span>
                <span v-else-if="c.isWeekend" class="day-weekend">หยุด</span>
              </template>
            </button>
          </div>
        </div>
      </div>

      <div class="holiday-list">
        <div class="holiday-list-head">
          <b>📋 รายการวันหยุดราชการ ปี พ.ศ. {{ year }} ({{ holidays.length }} วัน)</b>
          <span class="hint">คลิกวันที่ในปฏิทินเพื่อเพิ่ม/แก้ไข</span>
        </div>
        <div v-if="!holidays.length" class="hint" style="padding: 8px 0">
          ยังไม่ได้กำหนดวันหยุดราชการเพิ่มเติมในปีนี้
        </div>
        <div v-else class="holiday-rows">
          <div v-for="h in holidays" :key="h.id" class="holiday-row">
            <span class="h-date">{{ UI.thaiDate(h.date) }}</span>
            <span class="h-name">{{ h.name }}</span>
            <span class="h-acts">
              <button class="btn btn-outline btn-sm" title="แก้ไขชื่อวันหยุด" @click="openEdit(h)">✎</button>
              <button class="btn btn-outline btn-sm danger-btn" title="ลบวันหยุด" :disabled="saving" @click="removeHoliday(h)">✕</button>
            </span>
          </div>
        </div>
      </div>
    </template>

    <AppModal
      v-if="modalOpen"
      :title="form.id ? '✎ แก้ไขวันหยุดราชการ' : '🎌 กำหนดวันหยุดราชการ'"
      footer
      @close="modalOpen = false"
    >
      <div class="form-grid">
        <div class="form-group full">
          <label>วันที่</label>
          <div class="holiday-modal-date">{{ UI.thaiFullDate(form.date) }} ({{ form.date }})</div>
        </div>
        <div class="form-group full">
          <label>ชื่อวันหยุด <span class="req">*</span></label>
          <input
            id="holiday-name"
            v-model="form.name"
            maxlength="200"
            placeholder="เช่น วันขึ้นปีใหม่"
            @keyup.enter="saveHoliday"
          />
          <div class="hint" style="margin-top: 6px">
            ชื่อวันหยุดจะแสดงบนปฏิทินและรายการด้านล่าง · วันเสาร์–อาทิตย์ไม่ต้องเพิ่ม
          </div>
        </div>
      </div>
      <template #footer>
        <button
          v-if="form.id"
          class="btn btn-outline danger-btn"
          :disabled="saving"
          style="margin-right: auto"
          @click="removeHoliday(form)"
        >
          🗑 ลบวันหยุดนี้
        </button>
        <button class="btn btn-outline" :disabled="saving" @click="modalOpen = false">ยกเลิก</button>
        <button class="btn btn-primary" :disabled="saving || !String(form.name || '').trim()" @click="saveHoliday">
          {{ saving ? 'กำลังบันทึก...' : '▽ บันทึก' }}
        </button>
      </template>
    </AppModal>
  </div>
</template>

<style scoped>
.holiday-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.holiday-legend {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 12px;
  color: #64748b;
  margin-left: auto;
}
.lg-item { display: inline-flex; align-items: center; gap: 5px; }
.lg-box { display: inline-block; width: 12px; height: 12px; border-radius: 3px; border: 1px solid #cbd5e1; background: #fff; }
.lg-box.weekend { background: #fef2f2; border-color: #fecaca; }
.lg-box.holiday { background: #fecaca; border-color: #f87171; }
.lg-box.today { box-shadow: inset 0 0 0 2px #0f766e; }

.holiday-summary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.hs-card {
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 10px 14px;
  background: #f8fafc;
}
.hs-card.hs-work { background: #f0fdfa; border-color: #99f6e4; }
.hs-card.hs-holiday { background: #fef2f2; border-color: #fecaca; }
.hs-label { font-size: 12.5px; color: #475569; font-weight: 700; }
.hs-num { font-size: 26px; font-weight: 800; line-height: 1.15; margin: 2px 0; color: #0f172a; }
.hs-card.hs-work .hs-num { color: #0f766e; }
.hs-card.hs-holiday .hs-num { color: #b91c1c; }
.hs-sub { font-size: 11px; color: #64748b; }

.holiday-months {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 14px;
}
.holiday-month {
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 10px 8px 8px;
  background: #fff;
}
.month-title {
  text-align: center;
  font-weight: 800;
  font-size: 14px;
  color: #115e59;
  margin-bottom: 6px;
}
.day-head,
.day-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}
.day-head span {
  text-align: center;
  font-size: 10.5px;
  color: #64748b;
  padding: 2px 0;
  font-weight: 700;
}
.day-head span:first-child,
.day-head span:last-child { color: #dc2626; }
.day-cell {
  position: relative;
  min-height: 36px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: #fff;
  padding: 2px 1px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-family: inherit;
  color: #1e293b;
  overflow: hidden;
}
.day-cell.empty { cursor: default; background: transparent; }
.day-cell:not(.empty):hover { background: #f0fdfa; border-color: #99f6e4; }
.day-cell.weekend { background: #fef2f2; color: #b91c1c; cursor: not-allowed; }
.day-cell.weekend:hover { background: #fef2f2; border-color: transparent; }
.day-cell.holiday { background: #fee2e2; border-color: #fca5a5; color: #7f1d1d; }
.day-cell.holiday:hover { background: #fecaca; border-color: #f87171; }
.day-cell.today { box-shadow: inset 0 0 0 1.5px #0f766e; }
.day-num { font-size: 12.5px; font-weight: 700; line-height: 1.15; }
.day-name {
  max-width: 100%;
  font-size: 8.5px;
  line-height: 1.1;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.day-weekend { font-size: 8px; line-height: 1.1; color: #ef4444; opacity: 0.75; }

.holiday-list { margin-top: 16px; }
.holiday-list-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 8px;
  font-size: 14px;
}
.holiday-rows { display: flex; flex-direction: column; gap: 6px; }
.holiday-row {
  display: flex;
  align-items: center;
  gap: 10px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  padding: 7px 10px;
  background: #fffafa;
}
.h-date { font-size: 13px; font-weight: 700; color: #b91c1c; min-width: 92px; }
.h-name { flex: 1; font-size: 13.5px; }
.h-acts { display: flex; gap: 4px; }
.holiday-modal-date { font-size: 15px; font-weight: 700; color: #0f172a; }

@media (max-width: 640px) {
  .holiday-legend { margin-left: 0; }
  .holiday-months { grid-template-columns: repeat(auto-fill, minmax(210px, 1fr)); }
}
</style>
