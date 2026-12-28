<script setup>
/**
 * LeaveReview — หน้าต่างผู้ตรวจสอบคำขอลา (ขั้นที่ 1)
 *
 * ย้ายจาก openReview() ใน LeaveView.js
 *
 * จุดสำคัญของขั้นนี้: ผู้ตรวจสอบ "แก้ไขได้เฉพาะคอลัมน์ลามาแล้ว"
 * ค่าที่แก้จะถูกส่งไปเก็บที่ reviewed_stats แล้วถูกใช้แสดงแทนค่าจาก API
 * (เพราะตอนตรวจสอบอาจไม่ครบทุกประเภท — ดู LeaveDoc.vue)
 */
import { ref, computed, onMounted, watch } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import AppModal from './AppModal.vue';
import ApprovalSteps from './ApprovalSteps.vue';

const props = defineProps({
  record: { type: Object, required: true },
  /** 'office' | 'school' — เลือกชุดรายชื่อผู้อนุมัติขั้นต้นตามหน้าตั้งค่าของกลุ่มผู้ขอ */
  scope: { type: String, default: 'office' },
});

const emit = defineEmits(['close', 'done']);

const busy = ref(false);
const statsData = ref([]);

const r = computed(() => props.record);
const isVacation = computed(() => r.value.leave_type === 'ลาพักผ่อน');

const approverConfigLabel = computed(() =>
  props.scope === 'school'
    ? '⊛ เจ้าหน้าที่การลาของสถานศึกษา (3 ลำดับ)'
    : '⊛ เจ้าหน้าที่การลาของ สพป.แพร่ เขต 2 (3 ลำดับ)',
);

/*
 * เลือกผู้อนุมัติ (ใช้ได้ทุกประเภทการลา — ลาป่วย/ลากิจ/ลาคลอด/ลาพักผ่อน):
 *   · ปกติ → ผู้อนุมัติขั้นต้น (คอลัมน์ ❷ → chosen_level2_id)
 *   · ติ๊ก "ข้ามผู้อนุมัติขั้นต้น" → ผู้อนุมัติ (คอลัมน์ ❸)
 *     → ส่ง chosen_level3_id + skip_level2 ไปกับ PUT /review (ส่งถึงผู้อนุมัติทันที)
 *   (ผู้ใช้สั่ง 28 ธ.ค. 2569: เพิ่มส่วนข้ามผู้อนุมัติขั้นต้นให้คำขอลาป่วย ลากิจ ลาคลอด
 *    ทำงานเหมือนคำขอลาพักผ่อน)
 */
const skipLevel2 = ref(false);
const approvers = ref([]);
const chosenApproverId = ref('');
const approverError = ref('');
let loadApproverSeq = 0;

const approverLabel = computed(() => (skipLevel2.value ? 'เลือกผู้อนุมัติ' : 'เลือกผู้อนุมัติขั้นต้น'));
const approverColumnLabel = computed(() => (skipLevel2.value ? '❸ ผู้อนุมัติ' : '❷ ผู้อนุมัติขั้นต้น'));

async function loadApprovers() {
  const seq = ++loadApproverSeq;
  approverError.value = '';
  try {
    const level = skipLevel2.value ? 3 : 2;
    const d = await api.get(
      '/leave/approver-candidates?scope=' + encodeURIComponent(props.scope) + '&level=' + level,
    );
    if (seq !== loadApproverSeq) return;
    approvers.value = d.approvers || [];
  } catch (e) {
    if (seq !== loadApproverSeq) return;
    approvers.value = [];
    approverError.value = e.message || (skipLevel2.value ? 'โหลดรายชื่อผู้อนุมัติไม่สำเร็จ' : 'โหลดรายชื่อผู้อนุมัติขั้นต้นไม่สำเร็จ');
  }
}

watch(
  () => [props.record, props.scope],
  () => {
    skipLevel2.value = false;
    chosenApproverId.value = '';
    loadApprovers();
  },
  { immediate: true },
);

// ติ๊ก/ยกเลิก "ข้ามผู้อนุมัติขั้นต้น" → เปลี่ยนรายชื่อจากคอลัมน์ ❷ เป็น ❸
watch(skipLevel2, () => {
  chosenApproverId.value = '';
  loadApprovers();
});

const reviewTitle = computed(() =>
  isVacation.value ? 'ตรวจสอบคำขอลาพักผ่อน' : 'ตรวจสอบคำขอลาป่วย ลากิจ ลาคลอด',
);

const statusLabel = computed(() => {
  if (r.value.status === 'pending' && !r.value.reviewed) return '◷ รอตรวจสอบ';
  if (r.value.status === 'pending' && r.value.reviewed) return '◷ รออนุมัติ';
  if (r.value.status === 'approved') return '● อนุมัติแล้ว';
  if (r.value.status === 'rejected') return '✕ ไม่อนุมัติ';
  return r.value.status;
});

/* ---------- ตารางสถิติที่แก้ได้ ---------- */
const TYPES = computed(() =>
  isVacation.value
    ? ['ลาพักผ่อน']
    : ['ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร', 'การลาไปช่วยเหลือภริยาที่คลอดบุตร', 'ลาบวช'],
);

const usedMap = ref({});

onMounted(async () => {
  try {
    const sd = await api.get('/leave-stats?userId=' + r.value.user_id + '&excludeId=' + (r.value.id || 0));
    statsData.value = sd.stats || [];
  } catch {
    /* ไม่มีสถิติ → เริ่มที่ 0 */
  }
  const m = {};
  for (const t of TYPES.value) {
    m[t] = (statsData.value.find((s) => s.leave_type === t) || {}).used || 0;
  }
  usedMap.value = m;
});

/** รวมคอลัมน์ทั้งหมด — ของเดิมรวมทุกช่อง จึงต้องเปลี่ยนเมื่อกดแก้ */
const total = computed(() => TYPES.value.reduce((s, t) => s + (Number(usedMap.value[t]) || 0), 0));

const inputStyle = 'width: 60px; text-align: center; border: 1px solid #d1d5db; border-radius: 4px; padding: 2px 4px; font-size: 13px;';

const tdStyle = 'padding: 4px 12px; border: 1px solid #d1d5db; text-align: center;';
const thStyle = 'padding: 4px 12px; border: 1px solid #d1d5db; text-align: center;';

const HEAD = { sick: 'ป่วย', personal: 'กิจ', maternity: 'คลอดบุตร', assist: 'ช่วยเหลือภริยา', monk: 'บวช', vacation: 'ลาพักผ่อน' };
function headOf(t) {
  if (t === 'ลาป่วย') return HEAD.sick;
  if (t === 'ลากิจ') return HEAD.personal;
  if (t === 'ลาคลอดบุตร') return HEAD.maternity;
  if (t === 'การลาไปช่วยเหลือภริยาที่คลอดบุตร') return HEAD.assist;
  if (t === 'ลาบวช') return HEAD.monk;
  return HEAD.vacation;
}

/* ---------- ส่งผล ---------- */
async function doReview() {
  // ข้ามผู้อนุมัติขั้นต้น → ต้องเลือกผู้อนุมัติ (คอลัมน์ ❸) เสมอ
  if (skipLevel2.value && !chosenApproverId.value) {
    UI.toast('กรุณาเลือกผู้อนุมัติของคำขอนี้', 'error');
    return;
  }
  // ปกติ → ต้องเลือกผู้อนุมัติขั้นต้นก่อน (เมื่อมีรายชื่อจากคอลัมน์ ❷ ให้เลือก)
  if (!skipLevel2.value && approvers.value.length && !chosenApproverId.value) {
    UI.toast('กรุณาเลือกผู้อนุมัติขั้นต้นของคำขอนี้', 'error');
    return;
  }
  const nextRole = skipLevel2.value ? 'ผู้อนุมัติ' : 'ผู้อนุมัติขั้นต้น';
  const ok = await UI.confirm(
    `ตรวจสอบคำขอลา ${r.value.leave_type} ของ ${UI.personName(r.value)} แล้ว ยืนยันส่งต่อ${nextRole}?`,
    { okText: '● ตรวจสอบแล้ว' },
  );
  if (!ok) return;
  busy.value = true;
  try {
    const stats = {};
    for (const t of TYPES.value) stats[t] = { used: Number(usedMap.value[t]) || 0 };
    const body = { reviewed_stats: stats };
    if (skipLevel2.value) {
      // ข้ามขั้นอนุมัติขั้นต้น → ส่งตรงไปยังขั้นผู้อนุมัติ (ขั้น 3)
      body.skip_level2 = true;
      body.chosen_level3_id = Number(chosenApproverId.value);
    } else if (Number(chosenApproverId.value)) {
      // ส่งผู้อนุมัติขั้นต้นที่เลือกไปด้วย (ถ้าเลือกไว้)
      body.chosen_level2_id = Number(chosenApproverId.value);
    }
    const res = await api.put(`/leaves/${r.value.id}/review`, body);
    UI.toast(res.message);
    // ส่งต่อ id + ค่าที่ backend บันทึกจริง ให้หน้าหลักอัปเดตเฉพาะแถวนี้
    // (สายที่ตั้งไว้มีแค่ขั้นตรวจสอบ → สถานะเปลี่ยนเป็น "อนุมัติ" ทันที backend จึงคืน row มาให้)
    emit('done', { id: r.value.id, row: res.row || null });
    emit('close');
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    busy.value = false;
  }
}

async function doReject() {
  // ช่องเหตุผลของของเดิมใช้ prompt() ของเบราว์เซอร์ — คงไว้เพื่อไม่ให้พฤติกรรมต่าง
  const note = prompt('เหตุผลที่ไม่อนุญาติ (ไม่บังคับ):') || '';
  const ok = await UI.confirm(`ไม่อนุญาติคำขอลา ${r.value.leave_type} ของ ${UI.personName(r.value)}?`, {
    okText: '✕ ไม่อนุญาติ',
    danger: true,
  });
  if (!ok) return;
  busy.value = true;
  try {
    const res = await api.put(`/leaves/${r.value.id}/reject`, { note });
    UI.toast(res.message);
    emit('done');
    emit('close');
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <AppModal :title="'▭ ' + reviewTitle + ' — ' + (r.leave_no || '')" size="lg" footer @close="emit('close')">
    <div style="font-size: 14px">
      <!-- ---------- เลขที่ + สถานะ ---------- -->
      <div class="form-grid">
        <div class="form-group">
          <label style="font-weight: 700">เลขที่คำขอ</label>
          <div style="font-weight: 600">{{ r.leave_no || '-' }}</div>
        </div>
        <div class="form-group">
          <label style="font-weight: 700">สถานะ</label>
          <div>{{ statusLabel }}</div>
        </div>
      </div>

      <!-- ---------- หัวเอกสาร ---------- -->
      <div class="form-group full">
        <label style="font-weight: 700">วันที่</label>
        <div style="padding: 4px 0">{{ r.created_at ? UI.thaiDate(r.created_at.slice(0, 10)) : '-' }}</div>
      </div>
      <div class="form-group full">
        <label style="font-weight: 700">เขียนที่</label>
        <div style="padding: 4px 0">{{ r.writing_at || '-' }}</div>
      </div>
      <div class="form-group full">
        <label style="font-weight: 700">เรื่อง</label>
        <div style="padding: 4px 0; font-weight: 600">{{ r.leave_type }}</div>
      </div>
      <div class="form-group full">
        <label style="font-weight: 700">เรียน</label>
        <div style="padding: 4px 0; font-weight: 600">ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2</div>
      </div>
      <div class="form-group full">
        <label style="font-weight: 700">ข้าพเจ้า</label>
        <div style="padding: 4px 0">{{ UI.personName(r) }} {{ r.position || '' }}</div>
      </div>

      <!-- ---------- ช่วงวันลา ---------- -->
      <div class="form-grid">
        <div class="form-group">
          <label style="font-weight: 700">ขอลาตั้งแต่วันที่</label>
          <div style="padding: 4px 0">{{ UI.thaiDate(r.date_from) }}</div>
        </div>
        <div class="form-group">
          <label style="font-weight: 700">ถึงวันที่</label>
          <div style="padding: 4px 0">{{ UI.thaiDate(r.date_to) }}</div>
        </div>
        <div class="form-group">
          <label style="font-weight: 700">มีกำหนด</label>
          <div style="padding: 4px 0">{{ r.days || '-' }} วัน</div>
        </div>
      </div>

      <!-- ---------- ลาครั้งสุดท้าย ---------- -->
      <div
        v-if="r.last_leave_from || r.last_leave_to"
        class="form-group full"
        style="margin-top: 6px; padding-top: 6px; border-top: 1px dashed #e5e7eb"
      >
        <label style="font-weight: 700; color: #6b7280">ลาครั้งสุดท้าย</label>
        <div class="form-grid">
          <div class="form-group">
            <label>ตั้งแต่วันที่</label>
            <div>{{ r.last_leave_from ? UI.thaiDate(r.last_leave_from) : '-' }}</div>
          </div>
          <div class="form-group">
            <label>ถึงวันที่</label>
            <div>{{ r.last_leave_to ? UI.thaiDate(r.last_leave_to) : '-' }}</div>
          </div>
          <div class="form-group">
            <label>มีกำหนด</label>
            <div>{{ r.last_leave_days ? r.last_leave_days + ' วัน' : '-' }}</div>
          </div>
        </div>
      </div>

      <!-- ---------- ติดต่อระหว่างลา ---------- -->
      <div class="form-grid">
        <div class="form-group">
          <label style="font-weight: 700">ระหว่างลาติดต่อได้ที่</label>
          <div style="padding: 4px 0">{{ r.address || '-' }}</div>
        </div>
        <div class="form-group">
          <label style="font-weight: 700">เบอร์โทรศัพท์</label>
          <div style="padding: 4px 0">{{ r.phone || '-' }}</div>
        </div>
      </div>

      <!-- ---------- สถิติการลา (แก้ได้) ---------- -->
      <div class="form-group full" style="margin-top: 10px; padding-top: 10px; border-top: 2px solid #e5e7eb">
        <label style="font-weight: 700; margin-bottom: 6px; display: block">
          📊 สถิติการลาในปีงบประมาณนี้ (แก้ไขได้)
        </label>
        <table style="border-collapse: collapse; font-size: 13px; width: auto">
          <thead>
            <tr style="background: #f1f5f9">
              <th v-for="t in TYPES" :key="t" :style="thStyle">{{ headOf(t) }}<br />(วันทำการ)</th>
              <th :style="thStyle + ' font-weight:700;'">รวมเป็น<br />(วันทำการ)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td v-for="t in TYPES" :key="t" :style="tdStyle">
                <input
                  v-model.number="usedMap[t]"
                  type="number"
                  min="0"
                  :style="inputStyle"
                />
              </td>
              <td :style="tdStyle + ' font-weight:700; color:#059669;'">{{ total }}</td>
            </tr>
          </tbody>
        </table>
        <div class="hint" style="margin-top: 6px">
          แก้ได้เฉพาะคอลัมน์ "ลามาแล้ว" — ค่าที่แก้จะถูกใช้แสดงในใบลาแทนค่าจากระบบ
        </div>
      </div>

      <!-- ---------- มอบหมายงาน ---------- -->
      <div v-if="r.delegate_name" class="form-group full">
        <label style="font-weight: 700">มอบหมายงานให้ผู้ทำหน้าที่แทน</label>
        <div style="padding: 4px 0">{{ r.delegate_name }} ({{ r.delegate_position || '-' }})</div>
      </div>

      <div class="form-group full">
        <label style="font-weight: 700">ผู้ยื่นคำขอ</label>
        <div style="padding: 4px 0">{{ UI.personName(r) }} ({{ r.position || '-' }})</div>
      </div>

      <!-- ---------- ข้ามผู้อนุมัติขั้นต้น (ใช้ได้ทุกประเภทการลา: ป่วย/กิจ/คลอด/พักผ่อน) ---------- -->
      <div class="form-group full">
        <label style="display: inline-flex; align-items: center; gap: 8px; font-weight: 700; cursor: pointer">
          <input
            id="lv-skip-level2"
            v-model="skipLevel2"
            type="checkbox"
            style="width: 16px; height: 16px; cursor: pointer; flex-shrink: 0"
          />
          ข้ามผู้อนุมัติขั้นต้น
        </label>
        <div class="hint" style="margin-top: 4px">
          เมื่อติ๊กเลือก จะเปลี่ยนเป็น "เลือกผู้อนุมัติ" และส่งคำขอไปยังผู้อนุมัติทันที
        </div>
      </div>

      <!-- ---------- เลือกผู้อนุมัติขั้นต้น (คอลัมน์ ❷) / เลือกผู้อนุมัติ (คอลัมน์ ❸ เมื่อข้ามขั้นต้น) ---------- -->
      <div class="form-group full" id="lv-review-level2-section">
        <label style="font-weight: 700; display: block; margin-bottom: 5px">{{ approverLabel }}</label>
        <select
          id="lv-level2-approver"
          v-model="chosenApproverId"
          style="width: 100%; padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 14px; box-sizing: border-box"
        >
          <option value="">— {{ approverLabel }} —</option>
          <option v-for="a in approvers" :key="a.id" :value="String(a.id)">
            {{ a.name }}{{ a.position ? ' · ' + a.position : '' }}
          </option>
        </select>
        <div v-if="approverError" class="hint" style="color: #dc2626; margin-top: 6px">
          {{ approverError }}
        </div>
        <div v-else-if="!approvers.length" class="hint" style="color: #b45309; margin-top: 6px">
          ยังไม่มีรายชื่อ{{ skipLevel2 ? 'ผู้อนุมัติ' : 'ผู้อนุมัติขั้นต้น' }} — กำหนดได้ที่แท็บ "{{ approverConfigLabel }}" (คอลัมน์ {{ approverColumnLabel }})
        </div>
        <div v-else class="hint" style="margin-top: 6px">
          {{ skipLevel2 ? 'คนที่เลือกจะกลายเป็นผู้อนุมัติของคำขอนี้ (ข้ามขั้นอนุมัติขั้นต้น)' : 'คนที่เลือกจะกลายเป็นผู้อนุมัติขั้นต้นของคำขอนี้' }}
        </div>
      </div>

      <div class="form-group full">
        <label style="font-weight: 700">ความคืบหน้าการอนุมัติ</label>
        <ApprovalSteps :record="r" />
      </div>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="busy" @click="emit('close')">ยกเลิก</button>
      <button class="btn btn-danger" :disabled="busy" @click="doReject">✕ ไม่อนุญาติ</button>
      <button class="btn btn-primary" :disabled="busy" @click="doReview">● ตรวจสอบแล้ว</button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */
</style>
