<script setup>
/**
 * IncidentFormModal — ฟอร์มแจ้งเหตุ / แก้ไขรายการแจ้งเหตุ (ผู้ใช้สั่ง 30 พ.ย. 2569)
 *
 * ฟิลด์ตรงกับตาราง disasters ของระบบเดิม:
 *   ประเภท · เรื่อง · สถานที่ · อำเภอ · วันที่เกิดเหตุ · เวลา · รายละเอียด · ความเสียหาย
 *   (+ สถานะ — แสดงเฉพาะผู้ดูแล/เจ้าหน้าที่ที่ได้รับมอบหมาย)
 */
import { ref, computed, onMounted, watch } from 'vue';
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

/*
 * ประเภทการแจ้งเหตุ — ผู้ใช้สั่ง 30 พ.ย. 2569 (6 ด้านตามนโยบายความปลอดภัย)
 * ข้อความต้องตรงตามที่ผู้ใช้กำหนดทุกตัวอักษร
 */
const BASE_TYPES = [
  'การคุ้มครองสิทธิเสรีภาพ และศักดิ์ศรีความเป็นมนุษย์ทางการศึกษา',
  'ความรุนแรง การคุกคาม การล่วงละเมิด การทอดทิ้ง และการแสวงประโยชน์',
  'สุขภาวะ สุขภาพจิต และพฤติกรรมเสี่ยง',
  'ภัยดิจิทัล เทคโนโลยี และความมั่นคงปลอดภัยสารสนเทศ',
  'ภัยจากสังคม สิ่งแวดล้อม และปัจจัยแวดล้อมภายนอก',
  'ภัยพิบัติอุบัติเหตุเหตุฉุกเฉิน และความไม่ปลอดภัยทางกายภาพ',
];
const STATUSES = [
  { value: 'reported', label: 'แจ้งเหตุ' },
  { value: 'in_progress', label: 'กำลังดำเนินการ' },
  { value: 'done', label: 'เสร็จสิ้น' },
];

const d = computed(() => props.record || {});
const isEdit = computed(() => !!props.record);

const f = ref({
  type: d.value.type || BASE_TYPES[0],
  title: d.value.title || '',
  location: d.value.location || '',
  district: d.value.district || '',
  date: String(d.value.date || '').slice(0, 10) || UI.today(),
  time: d.value.time || '',
  detail: d.value.detail || '',
  damage: d.value.damage || '',
  status: d.value.status || 'reported',
});

/** ตัวเลือกประเภท — ถ้าเป็นข้อมูลเก่าที่ไม่ตรงรายการใหม่ ให้แสดงค่าของเดิมไว้ด้วย (ไม่เปลี่ยนประเภทให้เอง) */
const TYPES = computed(() => {
  const t = String(f.value.type || '');
  return t && !BASE_TYPES.includes(t) ? [...BASE_TYPES, t] : BASE_TYPES;
});

/**
 * ความกว้างขั้นต่ำของช่องประเภท — วัดจากตัวเลือกที่ยาวที่สุด (ผู้ใช้สั่ง 30 พ.ย. 2569)
 *   วัดด้วย canvas โดยใช้ฟอนต์ของช่อง select จริง แล้วเผื่อที่ให้ลูกศร dropdown
 *   ต้องวัดหลัง mount (ก่อนหน้านั้น element ยังไม่มี) และวัดใหม่เมื่อรายการเปลี่ยน
 */
const typeMinWidth = ref('100%');

function measureTypeWidth() {
  try {
    const el = document.getElementById('inc-type');
    const cs = el ? getComputedStyle(el) : null;
    const font = `${cs ? cs.fontSize : '15px'} ${cs ? cs.fontFamily : 'sans-serif'}`;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.font = font;
    let max = 0;
    for (const t of TYPES.value) max = Math.max(max, ctx.measureText(t).width);
    // +58px สำหรับลูกศรและ padding ภายในของ select
    typeMinWidth.value = Math.min(760, Math.ceil(max) + 58) + 'px';
  } catch (e) {
    typeMinWidth.value = '100%';
  }
}

onMounted(measureTypeWidth);
watch(TYPES, measureTypeWidth);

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
        <label>วันที่เกิดเหตุ<span class="req"> *</span></label>
        <ThaiDateField id="inc-date" v-model="f.date" />
      </div>

      <!-- ผู้ใช้สั่ง 30 พ.ย. 2569: ประเภทการแจ้งเหตุ อยู่ต่อจาก "วันที่เกิดเหตุ"
           + ขยายช่องให้กว้างพอดีกับตัวเลือกที่ยาวที่สุด -->
      <div class="form-group full">
        <label>ประเภทการแจ้งเหตุ<span class="req"> *</span></label>
        <select id="inc-type" v-model="f.type" :style="{ minWidth: typeMinWidth, width: '100%' }">
          <option v-for="t in TYPES" :key="t" :value="t">{{ t }}</option>
        </select>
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
