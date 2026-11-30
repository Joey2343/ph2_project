<script setup>
/**
 * IncidentFormModal — ฟอร์มแจ้งเหตุ / แก้ไขรายการแจ้งเหตุ (ผู้ใช้สั่ง 30 พ.ย. 2569)
 *
 * ฟิลด์ตรงกับตาราง disasters ของระบบเดิม:
 *   ประเภท · เรื่อง · สถานที่ · อำเภอ · วันที่เกิดเหตุ · เวลา · รายละเอียด · ความเสียหาย
 *   (+ สถานะ — แสดงเฉพาะผู้ดูแล/เจ้าหน้าที่ที่ได้รับมอบหมาย)
 */
import { ref, computed } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import AppModal from './AppModal.vue';
import ThaiDateField from './ThaiDateField.vue';

const props = defineProps({
  /** record ที่กำลังแก้ไข (null = แจ้งใหม่) */
  record: { type: Object, default: null },
  /** ผู้ใช้ดูแลการแจ้งเหตุได้หรือไม่ (admin/เจ้าหน้าที่ที่ได้รับมอบหมาย) */
  canManage: { type: Boolean, default: false },
});

const emit = defineEmits(['close', 'saved']);

const TYPES = ['วาตภัย', 'อุทกภัย', 'อัคคีภัย', 'ภัยแล้ง', 'เหตุฉุกเฉินอื่น ๆ'];
const STATUSES = [
  { value: 'reported', label: 'แจ้งเหตุ' },
  { value: 'in_progress', label: 'กำลังดำเนินการ' },
  { value: 'done', label: 'เสร็จสิ้น' },
];

const d = computed(() => props.record || {});
const isEdit = computed(() => !!props.record);

const f = ref({
  type: d.value.type || 'วาตภัย',
  title: d.value.title || '',
  location: d.value.location || '',
  district: d.value.district || '',
  date: String(d.value.date || '').slice(0, 10) || UI.today(),
  time: d.value.time || '',
  detail: d.value.detail || '',
  damage: d.value.damage || '',
  status: d.value.status || 'reported',
});

const saving = ref(false);

async function save() {
  if (saving.value) return;
  if (!String(f.value.title).trim()) return UI.toast('กรุณากรอกเรื่องที่แจ้งเหตุ', 'error');
  if (!f.value.date) return UI.toast('กรุณาระบุวันที่เกิดเหตุ', 'error');
  saving.value = true;
  try {
    const body = { ...f.value };
    if (!props.canManage) delete body.status;
    const res = isEdit.value
      ? await api.put('/incidents/' + props.record.id, body)
      : await api.post('/incidents', body);
    UI.toast(res.message || 'บันทึกเรียบร้อย');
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
  <AppModal
    :title="isEdit ? '✎ แก้ไขรายการแจ้งเหตุ' : '⚠ แจ้งเหตุ'"
    size="lg"
    footer
    @close="emit('close')"
  >
    <div class="form-grid">
      <div class="form-group">
        <label>ประเภทการแจ้งเหตุ<span class="req"> *</span></label>
        <select id="inc-type" v-model="f.type">
          <option v-for="t in TYPES" :key="t" :value="t">{{ t }}</option>
        </select>
      </div>

      <div class="form-group">
        <label>วันที่เกิดเหตุ<span class="req"> *</span></label>
        <ThaiDateField id="inc-date" v-model="f.date" />
      </div>

      <div class="form-group full">
        <label>เรื่องที่แจ้งเหตุ<span class="req"> *</span></label>
        <input id="inc-title" v-model="f.title" placeholder="เช่น น้ำท่วมโรงเรียน / หลังคาอาคารเรียนเสียหาย" />
      </div>

      <div class="form-group">
        <label>สถานที่เกิดเหตุ</label>
        <input id="inc-location" v-model="f.location" placeholder="เช่น โรงเรียนบ้าน… / หมู่ที่…" />
      </div>

      <div class="form-group">
        <label>อำเภอ</label>
        <input id="inc-district" v-model="f.district" placeholder="เช่น อำเภอลอง" />
      </div>

      <div class="form-group">
        <label>เวลาเกิดเหตุ</label>
        <input id="inc-time" v-model="f.time" type="time" />
      </div>

      <div v-if="canManage" class="form-group">
        <label>สถานะการดำเนินการ</label>
        <select id="inc-status" v-model="f.status">
          <option v-for="s in STATUSES" :key="s.value" :value="s.value">{{ s.label }}</option>
        </select>
      </div>

      <div class="form-group full">
        <label>รายละเอียด</label>
        <textarea
          id="inc-detail"
          v-model="f.detail"
          rows="3"
          placeholder="อธิบายเหตุการณ์โดยย่อ"
          style="width: 100%; resize: vertical"
        ></textarea>
      </div>

      <div class="form-group full">
        <label>ความเสียหาย / ความช่วยเหลือที่ต้องการ</label>
        <textarea
          id="inc-damage"
          v-model="f.damage"
          rows="2"
          placeholder="เช่น อาคาร 2 หลังเสียหาย ขอสนับสนุนวัสดุซ่อมแซม"
          style="width: 100%; resize: vertical"
        ></textarea>
      </div>
    </div>

    <template #footer>
      <button class="btn btn-outline" :disabled="saving" @click="emit('close')">ยกเลิก</button>
      <button class="btn btn-primary" :disabled="saving" @click="save">
        {{ saving ? 'กำลังบันทึก...' : (isEdit ? '▽ บันทึกการแก้ไข' : '⚠ ส่งแจ้งเหตุ') }}
      </button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */
</style>
