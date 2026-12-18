<script setup>
/**
 * LeaveApproveNote — หน้าต่างความเห็นผู้บังคับบัญชา (ขั้นที่ 2)
 *
 * ย้ายจาก Promise + UI.modal ใน LeaveView.decide() ตอน customLabel === 'อนุมัติขั้นต้น'
 *
 * ต่างจาก TravelDecide.vue: ขั้นนี้ไม่มีตัวเลือก checkbox แต่มีช่องข้อความอิสระ
 * ค่าเริ่มต้น "เห็นควรอนุญาต" และผู้อนุมัติแก้ได้ทั้งหมด
 *
 * ผู้ใช้สั่ง 12 พ.ย. 2569: แท็บ "ลาป่วย ลากิจ ลาคลอด (สถานศึกษา)"
 *   → เพิ่มส่วน "ตัวเลือกตำแหน่ง" **ก่อน** ส่วน "ความเห็นผู้บังคับบัญชา"
 *
 * ผู้ใช้สั่ง 18 ธ.ค. 2569:
 *   · ทั้งสาย สพป. และสถานศึกษา → มีตัวเลือกตำแหน่งก่อนความเห็น
 *   · เพิ่มส่วน "เลือกผู้อนุมัติ" (คอลัมน์ ❸ ผู้อนุมัติ ของหน้าตั้งค่าตามกลุ่มผู้ขอ)
 *     คนที่เลือกจะกลายเป็นผู้อนุมัติขั้นสุดท้ายของคำขอใบนั้น
 */
import { ref, computed, watch } from 'vue';
import api from '../../api/client.js';
import { UI } from '../../ui/ui.js';
import { Auth } from '../../stores/auth.js';
import { approvePositionOptions } from '../../lib/approve-position.js';
import AppModal from './AppModal.vue';

const props = defineProps({
  record: { type: Object, required: true },
  /** 'office' | 'school' — ใช้เลือกชุดรายชื่อผู้อนุมัติตามหน้าตั้งค่าของกลุ่มผู้ขอ */
  scope: { type: String, default: 'office' },
});

const emit = defineEmits(['close', 'confirm']);

const DEFAULT_NOTE = 'เห็นควรอนุญาต';
const note = ref(DEFAULT_NOTE);
const position = ref('');

/** ตัวเลือกตำแหน่ง — ใช้ชุดเดียวกับหน้าอนุมัติไปราชการ (รอง ผอ.สพป. 3 ตัวเลือก) */
const posOptions = computed(() => approvePositionOptions(Auth.user && Auth.user.position));

/*
 * เลือกผู้อนุมัติ (คอลัมน์ ❸ ผู้อนุมัติ ของหน้า ⊛ เจ้าหน้าที่การลา (3 ลำดับ))
 *   คนที่เลือกจะกลายเป็นผู้อนุมัติขั้นสุดท้ายของคำขอใบนี้ (chosen_level3_id)
 */
const finalApprovers = ref([]);
const finalApproverId = ref('');
const finalApproverError = ref('');

const approverConfigLabel = computed(() =>
  props.scope === 'school'
    ? '⊛ เจ้าหน้าที่การลาของสถานศึกษา (3 ลำดับ)'
    : '⊛ เจ้าหน้าที่การลาของ สพป.แพร่ เขต 2 (3 ลำดับ)',
);

async function loadFinalApprovers() {
  finalApproverError.value = '';
  try {
    const d = await api.get(
      '/leave/approver-candidates?scope=' + encodeURIComponent(props.scope) + '&level=3',
    );
    finalApprovers.value = d.approvers || [];
  } catch (e) {
    finalApprovers.value = [];
    finalApproverError.value = e.message || 'โหลดรายชื่อผู้อนุมัติไม่สำเร็จ';
  }
}

// เปิดใหม่ทุกครั้งที่เปลี่ยน record/scope — ไม่อีกข้อความ/ตำแหน่ง/ผู้อนุมัติเดิมค้างมาจากรายการก่อน
watch(
  () => [props.record, props.scope],
  () => {
    note.value = DEFAULT_NOTE;
    position.value = posOptions.value[0] || '';
    finalApproverId.value = '';
    loadFinalApprovers();
  },
  { immediate: true },
);

function confirm() {
  // ต้องเลือกผู้อนุมัติก่อนยืนยัน (เมื่อมีรายชื่อจากคอลัมน์ ❸ ให้เลือก)
  if (finalApprovers.value.length && !finalApproverId.value) {
    UI.toast('กรุณาเลือกผู้อนุมัติของคำขอนี้', 'error');
    return;
  }
  emit('confirm', {
    note: note.value,
    position: position.value,
    chosen_level3_id: Number(finalApproverId.value) || 0,
  });
}
</script>

<template>
  <AppModal title="อนุมัติขั้นต้น" footer @close="emit('close')">
    <div style="font-size: 16px">
      <div style="margin-bottom: 15px">
        ต้องการอนุมัติขั้นต้นคำขอลา {{ record.leave_type }} ของ {{ UI.personName(record) }} ใช่หรือไม่?
      </div>

      <!-- ---------- ตัวเลือกตำแหน่ง (ก่อนความเห็น — ทั้งสาย สพป. และสถานศึกษา) ---------- -->
      <label style="font-weight: 700; display: block; margin-bottom: 5px">กรุณาเลือกตำแหน่งที่จะอนุมัติ/อนุญาต</label>
      <select
        id="lv-level1-position"
        v-model="position"
        style="width: 100%; padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 14px; margin-bottom: 15px; box-sizing: border-box"
      >
        <option v-for="p in posOptions" :key="p" :value="p">{{ p }}</option>
      </select>

      <!-- ---------- เลือกผู้อนุมัติ (คอลัมน์ ❸ ของหน้าตั้งค่าเจ้าหน้าที่การลา) ---------- -->
      <label style="font-weight: 700; display: block; margin-bottom: 5px">เลือกผู้อนุมัติ</label>
      <select
        id="lv-final-approver"
        v-model="finalApproverId"
        style="width: 100%; padding: 8px 10px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 14px; margin-bottom: 8px; box-sizing: border-box"
      >
        <option value="">— เลือกผู้อนุมัติ —</option>
        <option v-for="a in finalApprovers" :key="a.id" :value="String(a.id)">
          {{ a.name }}{{ a.position ? ' · ' + a.position : '' }}
        </option>
      </select>
      <div v-if="finalApproverError" class="hint" style="color: #dc2626; margin-bottom: 15px">
        {{ finalApproverError }}
      </div>
      <div v-else-if="!finalApprovers.length" class="hint" style="color: #b45309; margin-bottom: 15px">
        ยังไม่มีรายชื่อผู้อนุมัติ — กำหนดได้ที่แท็บ "{{ approverConfigLabel }}" (คอลัมน์ ❸ ผู้อนุมัติ)
      </div>
      <div v-else class="hint" style="margin-bottom: 15px">
        คนที่เลือกจะกลายเป็นผู้อนุมัติขั้นสุดท้ายของคำขอนี้
      </div>

      <label style="font-weight: 700; display: block; margin-bottom: 5px">ความเห็นผู้บังคับบัญชา</label>
      <textarea
        v-model="note"
        style="width: 100%; min-height: 80px; padding: 8px; border: 1px solid #d1d5db; border-radius: 6px; font-size: 14px; box-sizing: border-box"
      ></textarea>
    </div>

    <template #footer>
      <button class="btn btn-outline" @click="emit('close')">ยกเลิก</button>
      <button class="btn btn-primary" @click="confirm">● อนุมัติขั้นต้น</button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ใช้คลาสจาก theme.css ของเดิมทั้งหมด */
</style>
