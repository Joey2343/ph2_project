<script setup>
/**
 * IncidentManageModal — บริหารจัดการรายการแจ้งเหตุ (ผู้ใช้สั่ง 30 พ.ย. 2569)
 *
 * เปิดจากปุ่ม "ดำเนินการ" ของเจ้าหน้าที่ที่ได้รับมอบหมาย (หรือ admin)
 *   → ดูข้อมูลที่แจ้งเข้ามา แล้วเปลี่ยนสถานะการดำเนินการได้
 *   · บันทึกผ่าน PUT /incidents/:id { status } (เซิร์ฟเวอร์ตรวจสิทธิ์ซ้ำ)
 */
import { ref } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import AppModal from './AppModal.vue';

const props = defineProps({
  record: { type: Object, required: true },
});

const emit = defineEmits(['close', 'saved']);

const STATUSES = [
  { value: 'reported', label: 'แจ้งเหตุ', desc: 'รับแจ้งแล้ว ยังไม่เริ่มดำเนินการ' },
  { value: 'in_progress', label: 'กำลังดำเนินการ', desc: 'อยู่ระหว่างแก้ไข/ช่วยเหลือ' },
  { value: 'done', label: 'เสร็จสิ้น', desc: 'ดำเนินการเรียบร้อยแล้ว' },
];

const status = ref(props.record.status || 'reported');
const saving = ref(false);

function nameOf(r) {
  return r.reporter_name || [r.reporter_title, r.first_name, r.last_name].filter(Boolean).join(' ') || '-';
}

async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    const res = await api.put('/incidents/' + props.record.id, { status: status.value });
    UI.toast(res.message || 'บันทึกสถานะเรียบร้อย');
    emit('saved');
    emit('close');
  } catch (e) {
    UI.toast(e.message, 'error');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <AppModal title="▭ บริหารจัดการรายการแจ้งเหตุ" size="lg" footer @close="emit('close')">
    <div class="form-grid">
      <div class="form-group">
        <label>วันที่เกิดเหตุ</label>
        <div>{{ UI.date(record.date) }}{{ record.time ? ' · ' + record.time : '' }}</div>
      </div>
      <div class="form-group">
        <label>ประเภท</label>
        <div>{{ record.type || '-' }}</div>
      </div>
      <div class="form-group full">
        <label>เรื่องที่แจ้งเหตุ</label>
        <div style="font-weight: 700">{{ record.title || '-' }}</div>
      </div>
      <div class="form-group">
        <label>สถานที่</label>
        <div>{{ record.location || '-' }}</div>
      </div>
      <div class="form-group">
        <label>อำเภอ</label>
        <div>{{ record.district || '-' }}</div>
      </div>
      <div class="form-group">
        <label>ผู้แจ้ง</label>
        <div>{{ nameOf(record) }}</div>
      </div>
      <div class="form-group">
        <label>เวลาเกิดเหตุ</label>
        <div>{{ record.time || '-' }}</div>
      </div>
      <div class="form-group full">
        <label>รายละเอียด</label>
        <div style="white-space: pre-wrap">{{ record.detail || '-' }}</div>
      </div>
      <div class="form-group full">
        <label>ความเสียหาย / ความช่วยเหลือที่ต้องการ</label>
        <div style="white-space: pre-wrap">{{ record.damage || '-' }}</div>
      </div>

      <div class="form-group full" style="border-top: 1px dashed var(--border); padding-top: 12px">
        <label>เปลี่ยนสถานะการดำเนินการ<span class="req"> *</span></label>
        <div class="choice-row">
          <label v-for="s in STATUSES" :key="s.value" class="choice-label" style="cursor: pointer">
            <input
              :id="'inc-manage-status-' + s.value"
              v-model="status"
              type="radio"
              name="inc-manage-status"
              :value="s.value"
            />
            <span>
              {{ s.label }}
              <span class="hint" style="display: block; font-weight: 400">{{ s.desc }}</span>
            </span>
          </label>
        </div>
      </div>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="saving" @click="emit('close')">ปิด</button>
      <button id="inc-manage-save" class="btn btn-primary" :disabled="saving" @click="save">
        {{ saving ? 'กำลังบันทึก...' : '▽ บันทึกสถานะ' }}
      </button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */
</style>
