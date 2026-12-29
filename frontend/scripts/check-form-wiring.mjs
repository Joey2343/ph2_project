/**
 * check-form-wiring.mjs — กันฟอร์มที่ "กรอกแล้วบันทึกไม่ได้"
 *
 * บั๊กที่เจอจริง 2 จุดใน DocumentsIncomingFormModal.vue (ลงทะเบียนรับหนังสือ)
 *
 * ① ช่อง "หนังสือจาก" ผูกกับ fromInput แต่ตอนตรวจ/บันทึกอ่าน fromOrg คนละตัว
 *    ทั้งสองตัวไม่เคยเชื่อมกัน → กรอกครบ กดบันทึก ก็ขึ้น
 *    "กรุณาเลือกหน่วยงานต้นเรื่อง" และไม่ยิง request เลย
 *
 * ② ThaiDateField อ่านค่าผ่าน document.getElementById(props.id)
 *    ถ้าไม่ไส่ id → UI.h ข้าม attribute ที่เป็น undefined → input ไม่มี id
 *    → getElementById('') = null → onChange return ทิ้ง → ไม่ emit เลย
 *    ผู้ใช้เลือกวันที่แล้วจอเปลี่ยน แต่ค่าที่บันทึกยังเป็นวันที่เดิม (ข้อมูลผิดเงียบ ๆ)
 *
 * ใช้: node scripts/check-form-wiring.mjs
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.vue$/.test(e.name)) out.push(p);
  }
  return out;
}

let pass = 0;
let fail = 0;
function check(ok, name, detail = '') {
  if (ok) { pass += 1; console.log(`  ✔ ${name}`); }
  else { fail += 1; console.log(`  ✖ ${name}`); if (detail) console.log(`      ${detail}`); }
}

/* ── ① ช่องที่ผู้ใช้พิมพ์ ต้องเป็นตัวเดียวกับที่ตรวจและบันทึก ─────────────── */
console.log('\n① ช่องกรอก ↔ ค่าที่บันทึก ต้องเป็นตัวเดียวกัน');

const incFile = join(ROOT, 'src', 'components', 'documents', 'DocumentsIncomingFormModal.vue');
const incRaw = readFileSync(incFile, 'utf8');
const inc = incRaw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

check(!/const\s+fromOrg\s*=\s*ref\(/.test(inc),
  'DocumentsIncomingFormModal: ไม่มีตัวแปร fromOrg คนละตัวกับช่องกรอกแล้ว',
  'ถ้ามีอีกตัว ต้องเชื่อมให้ช่องกรอกเขียนลงตัวเดียวกับที่ตรวจ/บันทึก');

// ตัวแปรที่ผูกกับ input ต้องถูกใช้ทั้งตอนตรวจว่าว่าง และตอน append ลง FormData
const validateFrom = /if\s*\(\s*!\s*fromInput\.value\.trim\(\)\s*\)/.test(inc);
const sendFrom = /fd\.append\(\s*'from_org'\s*,\s*fromInput\.value/.test(inc);
check(validateFrom,
  'DocumentsIncomingFormModal: ตอนตรวจ "หนังสือจาก" ว่าง ใช้ fromInput',
  'ต้องอ่านจากตัวเดียวกับที่ v-model ผูกกับช่อง ไม่ใช่ตัวแปรอีกตัวที่ไม่เคยถูกเขียน');
check(sendFrom,
  'DocumentsIncomingFormModal: ตอนบันทึก "หนังสือจาก" ใช้ fromInput',
  'ต้องอ่านจากตัวเดียวกับที่ v-model ผูกกับช่อง');

// ช่องวันที่ใหม่ต้องมีและต้องส่งค่าไปด้วย
check(/<label>ลงวันที่<\/label>/.test(inc),
  'DocumentsIncomingFormModal: มีช่อง "ลงวันที่"');
check(/fd\.append\('letter_date',/.test(inc),
  'DocumentsIncomingFormModal: ส่ง letter_date ไปกับ FormData');
check(/letterDate\.value\s*=\s*d\.value\.letter_date/.test(inc),
  'DocumentsIncomingFormModal: เติมค่า letter_date เดิมตอนแก้ไข');

/* ── ② ThaiDateField ต้องไม่พึ่ง document.getElementById ───────────────── */
console.log('\n② ThaiDateField ต้องผูกกับ input ของตัวเอง ไม่ใช่ id');

const tdfRaw = readFileSync(join(ROOT, 'src', 'components', 'ui', 'ThaiDateField.vue'), 'utf8');
// ตัดคอมเมนต์ออกก่อนตรวจ ไม่งั้นบรรทัดที่ "อธิบายบั๊ก" จะทำให้ตรวจผิด
const tdf = tdfRaw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
check(!/document\.getElementById\s*\(\s*props\.id\s*\)/.test(tdf),
  'ThaiDateField: ไม่อ่าน input ผ่าน document.getElementById(props.id)',
  'ถ้าไม่ใส่ id จะได้ null แล้ว onChange ไม่ emit → เลือกวันที่แล้วค่าไม่เปลี่ยน');
check(/inputEl\.value\s*=\s*picker\.querySelector\('input'\)/.test(tdf),
  'ThaiDateField: เก็บ reference ของ input ตัวเอง');
check(/UI\.readThaiDateInput\(el\)/.test(tdf),
  'ThaiDateField: อ่านค่าจาก element ที่ถือไว้');

const ui = readFileSync(join(ROOT, 'src', 'ui', 'ui.js'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/readThaiDateInput\(idOrEl\)/.test(ui),
  'UI.readThaiDateInput รับได้ทั้ง id และ element');

/* ── ③ ทุกจุดที่ใช้ ThaiDateField ต้องใช้งานได้ ─────────────────────────── */
console.log('\n③ การใช้งาน ThaiDateField');

const files = walk(join(ROOT, 'src'));
let usages = 0;
const withoutId = [];
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const re = /<ThaiDateField\b([^>]*)>/g;
  let m;
  while ((m = re.exec(src))) {
    usages += 1;
    if (!/\bid=/.test(m[1])) withoutId.push(relative(ROOT, f));
  }
}
check(usages > 0, `พบ ThaiDateField ${usages} จุดในโปรเจกต์`);
check(withoutId.length === 0,
  'ไม่มีจุดไหนเรียก ThaiDateField โดยไม่ส่ง id',
  'ไม่บังคับต้องมี id แล้ว แต่ถ้าไม่มีจะตรวจตอน runtime ไม่ได้ — ควรใส่: ' + withoutId.join(', '));

/* ── ④ ช่องที่ map มาจากข้อมูลเดิม ต้องพาคีย์ที่จำเป็นไปด้วย ──────── */
console.log('\n④ คีย์ที่ต้องพาไปกับฟอร์มแก้ไข (ถ้าหลุด = บันทึกซ้ำเป็นแถวใหม่)');

const office = readFileSync(join(ROOT, 'src', 'pages', 'OfficePage.vue'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const openEdit = office.match(/function\s+openEdit\s*\(\)\s*\{[\s\S]*?\n\}/);
// คอลัมน์ key ของ office_sections เป็น UNIQUE — ถ้า key หลุดจาก draft จะเป็น NULL
// → ON DUPLICATE KEY ไม่มีอะไรชนซ้ำ → INSERT แถวใหม่ทุกครั้งที่บันทึก
check(!!openEdit, 'OfficePage: พบฟังก์ชัน openEdit()');
if (openEdit) {
  const body = openEdit[0];
  check(/key:\s*s\.key/.test(body),
    'OfficePage.openEdit: พา `key` ไปกับ draft',
    'ถ้าไม่พา key ฝั่ง backend จะ INSERT แถวใหม่ทุกครั้งที่บันทึก (หน้าจะเติบโตไม่หยุด)');
  check(/sort:\s*(?:Number\()?s\.sort/.test(body),
    'OfficePage.openEdit: พา `sort` ไปกับ draft',
    'ถ้าไม่พา sort ลำดับหัวข้อจะเพี้ยนทุกครั้งที่บันทึก');
}

/* ── ⑥ ปั้มรับทับไฟล์เดิม + ส่งไฟล์แนบทั้งหมดเข้า "ส่งไปรษณีย์ภายในเขต" ────
 *
 * ผู้ใช้สั่ง 11 พ.ย. 2569
 *   "ลงทะเบียนรับหนังสือ-ลงเลขหนังสือรับ-ปั้มรับ (ทับไฟล์เดิม ไม่สร้างไฟล์ใหม่)-บันทึก
 *    จะเปิดหน้าต่างส่งไปรษณีย์ภายในเขต (ให้ดึงไฟล์แนบทั้งหมดมาแนบส่งด้วย)"
 */
console.log('\n⑥ ปั้มรับทับไฟล์เดิม + ส่งไฟล์แนบทั้งหมดไปหน้าส่งไปรษณีย์');

check(/fd\.append\('stamp_replace',\s*stampReplacePath\.value\)/.test(inc),
  'DocumentsIncomingFormModal: ส่ง stamp_replace ไปกับ FormData',
  'ถ้าไม่ส่ง ไฟล์ที่ปั้มจะถูกเพิ่มเป็นไฟล์ใหม่ (มี 2 ฉบับ) แทนที่จะทับไฟล์เดิม');
check(/stampReplacePath\.value\s*=\s*existingFirstFile\.value/.test(inc),
  'DocumentsIncomingFormModal: จำ path ไฟล์เดิมตอนปั้มจากไฟล์เดิม');
check(/stampRowKey\.value = row\.key/.test(inc) && /stampFile\.value = row\.file/.test(inc),
  'DocumentsIncomingFormModal: ปั้มจากไฟล์ที่เพิ่งเลือก → แทนที่ไฟล์ในแถวนั้น (ไม่แทนที่ไฟล์เดิมของเอกสาร)');
check(/const savedPaths\s*=\s*Array\.isArray\(res\s*&&\s*res\.files\)\s*\?\s*res\.files\s*:\s*\[\]/.test(inc),
  'DocumentsIncomingFormModal: อ่านรายการไฟล์แนบทั้งหมดจากผลบันทึก (res.files)');
check(/loadAttachmentEntries\(savedPaths,\s*savedNames\)/.test(inc),
  'DocumentsIncomingFormModal: ดาวน์โหลดไฟล์แนบเดิมกลับมาเป็น File + ชื่อที่ตั้งไว้');
check(/files:\s*allEntries\.length\s*\n?\s*\?\s*allEntries\s*\n?\s*:\s*entries\.map\(\(e\) => \(\{ file: e\.file, givenName: String\(e\.name \|\| ''\)\.trim\(\) \}\)\)/.test(inc),
  'DocumentsIncomingFormModal: ส่งไฟล์ทั้งหมดพร้อมชื่อเข้า open-postal (ทั้งไฟล์เดิมและไฟล์ใหม่)');

const docsPageSrc = readFileSync(join(ROOT, 'src', 'pages', 'DocumentsPage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/DocumentsView\.openPostalForm\(files\s*\|\|\s*\[\],\s*prefill\s*\|\|\s*\{\}\)/.test(docsPageSrc),
  'DocumentsPage: เปิดหน้าส่งไปรษณีย์พร้อมไฟล์ที่ได้รับจากฟอร์ม');

const viewSrc = readFileSync(join(ROOT, 'src', 'views', 'DocumentsView.js'), 'utf8');
check(/prefilledFiles\.slice\(0,\s*7\)\.forEach\(function \(entry\) \{[\s\S]{0,180}?addPostalFileRow\(entry\.file, entry\.givenName \|\| ''\)/.test(viewSrc),
  'DocumentsView.openPostalForm: เติมไฟล์ที่ส่งมาให้อัตโนมัติ (รองรับ File และ { file, givenName })');

/* ── ⑦ ตำแหน่งที่เลือกตอน "อนุมัติขั้นต้น" ของสายสถานศึกษา ───────────────
 *
 * ผู้ใช้สั่ง 12 พ.ย. 2569
 *   · ไปราชการ (สถานศึกษา) → ตัวเลือกตำแหน่งต่อจาก "กรุณาเลือกการพิจารณา"
 *   · ลา (แท็บสถานศึกษา) → ตัวเลือกตำแหน่ง "ก่อน" ความเห็นผู้บังคับบัญชา
 */
console.log('\n⑦ ตัวเลือกตำแหน่งในหน้าอนุมัติขั้นต้น (สายสถานศึกษา)');

const travelDecide = readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelDecide.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/const showPosition = computed\([\s\S]{0,160}?mode === 'final' \|\| \(props\.mode === 'level1' && isSchool\.value\)/.test(travelDecide),
  'TravelDecide: แสดงตัวเลือกตำแหน่งในขั้นอนุมัติขั้นต้นของสถานศึกษา');
check(/<template v-if="showPosition">/.test(travelDecide),
  'TravelDecide: ตำแหน่งแสดงหลังส่วนเลือกการพิจารณา (v-if="showPosition")');
check(/position: showPosition\.value \? position\.value : ''/.test(travelDecide),
  'TravelDecide: ส่งตำแหน่งที่เลือกกลับไปกับผลยืนยัน');

const travelPage = readFileSync(join(ROOT, 'src', 'pages', 'TravelPage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/if \(out && out\.position\) body\.position = out\.position/.test(travelPage),
  'TravelPage: ส่ง position ไปกับ PUT /travel/:id/approve เมื่อมี');

const leaveNote = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveApproveNote.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/scope: \{ type: String, default: 'office' \}/.test(leaveNote),
  'LeaveApproveNote: รับ prop scope (office | school)');
check(!/กรุณาเลือกตำแหน่งที่จะอนุมัติ\/อนุญาต/.test(leaveNote) &&
  !/lv-level1-position/.test(leaveNote) &&
  !/approvePositionOptions/.test(leaveNote),
  'LeaveApproveNote: เอาส่วน "กรุณาเลือกตำแหน่งที่จะอนุมัติ/อนุญาต" ออกแล้ว');
check(/emit\('confirm', \{\s*\n\s*note: note\.value,/.test(leaveNote),
  'LeaveApproveNote: ส่ง note กลับไป');

const leavePageSrc = readFileSync(join(ROOT, 'src', 'pages', 'LeavePage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/:scope="current === 'general-school' \? 'school' : 'office'"/.test(leavePageSrc),
  'LeavePage: ส่ง scope ให้หน้าต่างอนุมัติขั้นต้นตามแท็บ');
check(/if \(position\) body\.position = position/.test(leavePageSrc),
  'LeavePage: ส่ง position ไปกับ PUT /leaves/:id/approve เมื่อมี');

/* ---------- ตัวเลือกตำแหน่ง: ต้องมี 3 ตัวเลือกของรอง ผอ.สพป. ---------- */
{
  const posHelper = readFileSync(join(ROOT, 'src', 'lib', 'approve-position.js'), 'utf8');
  check(/DEPUTY_OPTIONS/.test(posHelper) && posHelper.includes('รักษาราชการแทน') && posHelper.includes('ปฏิบัติราชการแทน'),
    'approve-position.js: มี 3 ตัวเลือกของรอง ผอ.สพป.');
  check(/approvePositionOptions\(Auth\.user\?\.position\)/.test(travelDecide),
    'TravelDecide: ใช้ตัวช่วยกลาง approvePositionOptions()');
  check(/approvePositionOptions\(Auth\.user\?\.position\)/.test(leavePageSrc),
    'LeavePage: ใช้ตัวช่วยกลาง approvePositionOptions()');

  const { approvePositionOptions } = await import('../src/lib/approve-position.js');
  const deputy = approvePositionOptions('รองผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
  check(deputy.length === 3 && deputy[1].includes('รักษาราชการแทน') && deputy[2].includes('ปฏิบัติราชการแทน'),
    'ตัวช่วยคืน 3 ตัวเลือกสำหรับรอง ผอ.สพป. (ตำแหน่งจริง/รักษาราชการแทน/ปฏิบัติราชการแทน)',
    JSON.stringify(deputy));
  const other = approvePositionOptions('เจ้าหน้าที่ธุรการ');
  check(other.length === 4 && other[1].includes('รองผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2'),
    'ตำแหน่งอื่น ๆ ยังมี 3 ตัวเลือกของรอง ผอ.สพป. ให้เลือก',
    JSON.stringify(other));
  const director = approvePositionOptions('ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
  check(director.length === 2 && director[1] === 'ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2 ปฏิบัติราชการแทน เลขาธิการคณะกรรมการการศึกษาขั้นพื้นฐาน',
    'ผอ.สพป.: ตัวเลือกที่ 2 = ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2 ปฏิบัติราชการแทน เลขาธิการคณะกรรมการการศึกษาขั้นพื้นฐาน',
    JSON.stringify(director));
}

/* ── ⑧ ลงนามในร่างเอกสาร: คลิกแล้วต้องถามก่อนวางลายเซ็น (ผู้ใช้สั่ง 12 พ.ย. 2569) ──
 *
 * เดิมคลิกที่หน้าเอกสาร = วางลายเซ็นทันที (เผลอคลิกก็ได้ลายเซ็นเกิน)
 * ตอนนี้ต้องขึ้นเมนู 1) วางลายเซ็น 2) ยกเลิก ก่อน
 * การลากจากแถบเครื่องมือ/ลากย้าย/ลบ/ย่อ-ขยาย ต้องยังทำงานเหมือนเดิม
 */
console.log('\n⑧ ลงนามในร่างเอกสาร: คลิกในเอกสารต้องเลือกก่อนวางลายเซ็น');

const signEditor = readFileSync(join(ROOT, 'src', 'sign-editor', 'main.js'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/function openPlaceMenu\(pageIndex, clientX, clientY\)/.test(signEditor),
  'sign-editor: มีเมนูยืนยันการวางลายเซ็น');
check(/ok\.textContent = '1\. วางลายเซ็น'/.test(signEditor), 'เมนูมีตัวเลือก “1. วางลายเซ็น”');
check(/cancel\.textContent = '2\. ยกเลิก'/.test(signEditor), 'เมนูมีตัวเลือก “2. ยกเลิก”');
check(/openPlaceMenu\(pageWraps\.indexOf\(wrap\), e\.clientX, e\.clientY\)/.test(signEditor),
  'คลิกในหน้าเอกสาร → เปิดเมนู (ไม่วางลายเซ็นทันที)',
  'ถ้าเรียก placeStamp ตรง ๆ ผู้ใช้เผลอคลิกแล้วจะได้ลายเซ็นเกิน');
check(!/if \(e\.target !== canvas && e\.target !== wrap\) return;\s*\n\s*placeStamp\(/.test(signEditor),
  'ไม่มีทางวางลายเซ็นทันทีจากการคลิกหน้าเอกสาร');
check(/onMenuKeyDown[\s\S]{0,120}?Escape/.test(signEditor), 'กด Esc ปิดเมนูได้');
check(/placeMenu\.contains\(e\.target\)\) closePlaceMenu\(\)/.test(signEditor),
  'คลิกที่อื่นปิดเมนู (ไม่วางลายเซ็น)');
// ของเดิมต้องยังอยู่
check(/del\.title = 'ลบลายเซ็นนี้'/.test(signEditor), 'ยังลบลายเซ็นได้ (ปุ่ม ✕)');
check(/rz\.title = 'ปรับขนาดลายเซ็น \(ลากมุมขวาล่าง\)'/.test(signEditor), 'ยังย่อ/ขยายลายเซ็นได้ (⤡)');
check(/stamp\.addEventListener\('pointermove'/.test(signEditor), 'ยังลากย้ายลายเซ็นได้');
check(/source\.addEventListener\('pointerup'[\s\S]{0,400}?placeStamp\(i, e\.clientX, e\.clientY\)/.test(signEditor),
  'ลากลายเซ็นจากแถบเครื่องมือลงเอกสารยังวางทันทีเหมือนเดิม');

const signHtml = readFileSync(join(ROOT, 'sign-editor.html'), 'utf8');
check(/\.sig-place-menu \{/.test(signHtml), 'sign-editor.html: มีสไตล์เมนูวางลายเซ็น');

/* ── ⑨ หน้าต่างอนุมัติบันทึกข้อความ: ตัวเลือกต้องไม่ซ้อนกันบนแท็บเล็ต ──────
 *
 * ผู้ใช้แจ้ง 12 พ.ย. 2569: "ปฏิบัติราชการ/รักษาราชการแทน" บนแท็บเล็ต
 * ตัวหนังสือกับช่องติ๊กซ้อนกัน อ่านไม่ออก
 * สาเหตุ: flex + whiteSpace: nowrap → ข้อความล้นทับกัน
 */
console.log('\n⑨ MemoDecide: แถวตัวเลือกไม่ซ้อนกัน (เดสก์ท็อป + แท็บเล็ต)');

const memoDecide = readFileSync(join(ROOT, 'src', 'components', 'ui', 'MemoDecide.vue'), 'utf8');
const memoDecideCode = memoDecide
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(!/whiteSpace: 'nowrap'/.test(memoDecideCode),
  'MemoDecide: ไม่มี whiteSpace nowrap ในแถวตัวเลือกแล้ว',
  'nowrap ทำให้ข้อความล้นออกมาทับช่องติ๊ก/ตัวเลือกถัดไปบนจอแคบ');
check(!/:style="radioStyle"/.test(memoDecideCode), 'MemoDecide: เลิกใช้ inline radioStyle แล้ว');
check(/\.choice-row \{[\s\S]{0,200}?display: grid;[\s\S]{0,120}?repeat\(auto-fit, minmax\(190px, 1fr\)\)/.test(memoDecideCode),
  'MemoDecide: แถวตัวเลือกใช้ grid ตัดบรรทัดอัตโนมัติ');
check(/\.choice-label \{[\s\S]{0,220}?white-space: normal;/.test(memoDecideCode),
  'MemoDecide: ข้อความตัวเลือกตัดขึ้นบรรทัดใหม่ได้');
check(/\.choice-label input\[type='checkbox'\][\s\S]{0,160}?flex: 0 0 auto/.test(memoDecideCode),
  'MemoDecide: ช่องติ๊กไม่ถูกบีบ (flex: 0 0 auto)');
check(/@media \(max-width: 700px\)[\s\S]{0,80}?\.choice-row[\s\S]{0,60}?grid-template-columns: 1fr/.test(memoDecideCode),
  'MemoDecide: จอแคบ (< 700px) แสดงตัวเลือกเป็นคอลัมน์เดียว');
{
  const rows = (memoDecideCode.match(/class="choice-row"/g) || []).length;
  check(rows >= 4, `MemoDecide: ใช้ .choice-row ครบทุกส่วน (พบ ${rows} จุด)`,
    'อนุมัติขั้นต้น · ขั้นตอนการพิจารณา · ผ่านเรื่อง/เสนอต่อ · ปฏิบัติราชการฯ · บันทึกสั่งการ');
}

/* ── ⑩ ใบลา: วันลาพักผ่อนสะสมต้องเป็นยอดของผู้ขอลา + ปีของใบลา ────────────
 *
 * ผู้ใช้แจ้ง 16 พ.ย. 2569: ใบลา 76/2570 แสดงสะสม 5 วัน แต่ยอดจริง 20 วัน
 * สาเหตุ: LeaveDoc เรียก /my-leave-balance โดยไม่ส่ง userId/year → ได้ยอดของผู้เปิดดู
 */
console.log('\n⑩ ใบลา: วันลาพักผ่อนสะสมของผู้ขอลา');

const leaveDoc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveDoc.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/api\.get\('\/my-leave-balance' \+ qs\)/.test(leaveDoc), 'LeaveDoc: เรียก /my-leave-balance พร้อม query');
check(/userId=' \+ encodeURIComponent\(r\.value\.user_id/.test(leaveDoc),
  'LeaveDoc: ส่ง userId ของ "ผู้ขอลา" (ไม่ใช่ของผู้เปิดดู)');
check(/&year=' \+ fy/.test(leaveDoc), 'LeaveDoc: ส่งปีงบประมาณของใบลาไปด้วย');
check(/function fiscalYearBE\(iso\)/.test(leaveDoc), 'LeaveDoc: มีฟังก์ชันคำนวณปีงบประมาณจากวันที่ลา');
check(/m >= 10 \? be \+ 1 : be/.test(leaveDoc), 'LeaveDoc: ต.ค. นับเป็นปีงบประมาณถัดไป');

const reqSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8');
check(/const targetId = Number\(req\.query\.userId\) \|\| req\.user\.id/.test(reqSrc),
  'backend: /my-leave-balance รับ userId ได้');
check(/canViewLeaveBalanceOfUser\(req\.user, targetId\)/.test(reqSrc),
  'backend: ตรวจสิทธิ์ก่อนดูยอดของคนอื่น');

/* ── ⑪ เขียนบันทึกข้อความ: ช่อง "เรียน" ต้องพิมพ์แก้ได้ (ค่าเริ่มต้นคงเดิม) ──
 *
 * ผู้ใช้สั่ง 17 พ.ย. 2569
 */
console.log('\n⑪ เขียนบันทึกข้อความ: ช่อง "เรียน" พิมพ์ได้');

const memoForm = readFileSync(join(ROOT, 'src', 'components', 'ui', 'MemoForm.vue'), 'utf8');
const memoFormCode = memoForm
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/const toText = ref\(m\.value\.to_text \|\| 'ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2'\)/.test(memoFormCode),
  'MemoForm: ค่าเริ่มต้นของ "เรียน" = ผู้อำนวยการสำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2');
check(/<input v-model="toText"[^>]*\/>/.test(memoFormCode) && !/<input v-model="toText"[^>]*readonly/.test(memoFormCode),
  'MemoForm: ช่อง "เรียน" ไม่ readonly แล้ว (พิมพ์แก้ได้)',
  'ผู้ใช้สั่ง 17 พ.ย. 2569 — ยังคงค่าเริ่มต้นเดิมไว้');

/* ── ⑫ หน้าเจ้าหน้าที่: แท็บ "ผู้อำนวยการสถานศึกษา" ────────────────────────
 *
 * ผู้ใช้สั่ง 18 พ.ย. 2569: แยกผู้ที่กำหนดสิทธิ์เป็น ผอ.สถานศึกษา มาอยู่แท็บนี้
 */
console.log('\n⑫ หน้าเจ้าหน้าที่: แท็บผู้อำนวยการสถานศึกษา');

const staffSrc = readFileSync(join(ROOT, 'src', 'pages', 'StaffPage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/\{ key: 'director', label: '[^']*ผู้อำนวยการสถานศึกษา' \}/.test(staffSrc),
  'StaffPage: มีแท็บ "ผู้อำนวยการสถานศึกษา"');
check(/staffGroup = computed\([\s\S]{0,120}?tab\.value === 'director' \? 'school' : 'office'/.test(staffSrc),
  'StaffPage: แท็บนี้ดึงรายชื่อฝั่งสถานศึกษา (user_group=school)');
check(/function isSchoolDirector\(u\)[\s\S]{0,260}?role === 'school_director'/.test(staffSrc),
  'StaffPage: นับผู้ที่ role = school_director เป็น ผอ.สถานศึกษา');
check(/function isSchoolDirector\(u\)[\s\S]{0,420}?pos\.includes\('ผู้อำนวยการสถานศึกษา'\)[\s\S]{0,120}?!pos\.startsWith\('รอง'\)/.test(staffSrc),
  'StaffPage: ตำแหน่ง "ผู้อำนวยการสถานศึกษา" ก็นับ (ยกเว้น "รอง…")');
check(/tab\.value === 'director' \? list\.filter\(isSchoolDirector\) : list/.test(staffSrc) ||
  /if \(tab\.value === 'director'\) staff\.value = list\.filter\(isSchoolDirector\)/.test(staffSrc),
  'StaffPage: กรองเฉพาะ ผอ.สถานศึกษา ในแท็บผู้อำนวยการสถานศึกษา');
check(/tab\.value === 'school'\) staff\.value = list\.filter\(\(u\) => !isSchoolDirector\(u\)\)/.test(staffSrc),
  'StaffPage: แท็บเจ้าหน้าที่สถานศึกษาไม่แสดง ผอ.สถานศึกษา (มีแท็บแยกแล้ว)',
  'ผู้ใช้สั่ง 19 พ.ย. 2569');

/* ── ⑬ เจ้าหน้าที่การลาของสถานศึกษา: แสดงเฉพาะ ผอ.สถานศึกษา ───────────────
 *
 * ผู้ใช้สั่ง 19 พ.ย. 2569
 */
console.log('\n⑬ เจ้าหน้าที่การลาของสถานศึกษา: เฉพาะ ผอ.สถานศึกษา');

const leaveApproversSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveApprovers.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/function isSchoolDirector\(u\)[\s\S]{0,260}?role === 'school_director'/.test(leaveApproversSrc),
  'LeaveApprovers: นับ role = school_director เป็น ผอ.สถานศึกษา');
check(/pos\.includes\('ผู้อำนวยการสถานศึกษา'\)[\s\S]{0,120}?!pos\.startsWith\('รอง'\)/.test(leaveApproversSrc),
  'LeaveApprovers: ตำแหน่ง "ผู้อำนวยการสถานศึกษา" นับด้วย (ยกเว้น "รอง…")');
check(/return isSchoolScope\.value \? isSchoolDirector\(u\) : true/.test(leaveApproversSrc),
  'LeaveApprovers: ฝั่งสถานศึกษากรองเฉพาะ ผอ.สถานศึกษา');

/* ── ⑭ กำหนดผู้อนุมัติไปราชการ: แท็บสถานศึกษาแสดงเฉพาะ ผอ.สถานศึกษา ─────────
 *
 * ผู้ใช้สั่ง 19 พ.ย. 2569
 */
console.log('\n⑭ กำหนดผู้อนุมัติไปราชการ: แท็บสถานศึกษาเฉพาะ ผอ.สถานศึกษา');

const travelApproversSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelApprovers.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/function isSchoolDirector\(u\)[\s\S]{0,260}?role === 'school_director'/.test(travelApproversSrc),
  'TravelApprovers: นับ role = school_director เป็น ผอ.สถานศึกษา');
check(/const schoolDirectors = computed\(\(\) => schoolStaff\.value\.filter\(isSchoolDirector\)\)/.test(travelApproversSrc),
  'TravelApprovers: มีรายชื่อเฉพาะ ผอ.สถานศึกษา');
check(/tab\.value === 'office' \? officeStaff\.value : schoolDirectors\.value/.test(travelApproversSrc),
  'TravelApprovers: แท็บสถานศึกษาแสดงเฉพาะ ผอ.สถานศึกษา');
check(/🎓 ผู้อำนวยการสถานศึกษา \(\{\{ schoolDirectors\.length \}\}\)/.test(travelApproversSrc),
  'TravelApprovers: ชื่อแท็บเป็น "ผู้อำนวยการสถานศึกษา"',
  'ผู้ใช้สั่ง 19 พ.ย. 2569 — เปลี่ยนจาก "เจ้าหน้าที่สถานศึกษา"');
check(/for \(const u of schoolStaff\.value\)[\s\S]{0,200}?schoolMap\.value\[String\(u\.id\)\]/.test(travelApproversSrc),
  'TravelApprovers: ตอนบันทึกยังวนทุกคน (ค่าเดิมของคนที่ไม่แสดงไม่หาย)');

/* ── ⑮ รายงานการลงเวลาทำงาน: ตัวกรอง "ชื่อบุคลากร" เป็นตัวกรองแรก ─────────
 *
 * ผู้ใช้สั่ง 20 พ.ย. 2569 (เฉพาะเจ้าหน้าที่ สพป. · พิมพ์ค้นหาได้)
 */
console.log('\n⑮ รายงานการลงเวลาทำงาน: ตัวกรองชื่อบุคลากร');

const clockSrc = readFileSync(join(ROOT, 'src', 'pages', 'ClockPage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/id="rp-person"/.test(clockSrc), 'ClockPage: มีช่อง "ชื่อบุคลากร" (rp-person)');
{
  const modalAt = clockSrc.indexOf('รายงานการลงเวลาทำงาน');
  const personAt = clockSrc.indexOf('id="rp-person"');
  const yearAt = clockSrc.indexOf('id="rp-year"');
  check(modalAt > -1 && personAt > modalAt && yearAt > personAt,
    'ช่อง "ชื่อบุคลากร" อยู่ก่อนตัวกรองปี พ.ศ. (เป็นตัวกรองแรก)',
    `ตำแหน่ง: modal=${modalAt} person=${personAt} year=${yearAt}`);
}
check(/<datalist id="rp-person-list">/.test(clockSrc), 'มี datalist ให้เลือก/พิมพ์ค้นหาชื่อ');
check(/personPool\.value = list\.filter\(\(u\) => \(u\.user_group \|\| 'office'\) !== 'school'\)/.test(clockSrc),
  'รายชื่อตัวเลือกเอาเฉพาะเจ้าหน้าที่ สพป. (ไม่รวมสถานศึกษา)');
check(/user_ids=' \+ encodeURIComponent\(ids\.join\(','\)\)/.test(clockSrc),
  'ส่ง user_ids ไปกรองที่เซิร์ฟเวอร์ (สร้าง query จาก id ที่ตรงกับชื่อ)');
check(/api\.get\('\/time\/report\?period='[\s\S]{0,220}?\+ qs\)/.test(clockSrc) &&
      /report\.xlsx\?period='[\s\S]{0,220}?\+ qs/.test(clockSrc),
  'ทั้งรายงานบนจอและไฟล์ Excel ใช้ตัวกรองเดียวกัน');

/* ผู้ใช้สั่ง 1 ธ.ค. 2569: รายงานการลงเวลาทำงานมีคอลัมน์ "ล่วงเวลา" */
check(/<th>ล่วงเวลา<\/th>/.test(clockSrc), 'รายงานบนจอมีคอลัมน์ "ล่วงเวลา"');
check(/function otText\(r\)/.test(clockSrc) && /\{\{ otText\(r\) \}\}/.test(clockSrc),
  'แถวรายงานแสดงช่วงเวลาล่วงเวลาจาก ot_in/ot_out');

/* ── ⑯ ลงเวลาทำงานล่วงเวลา (OT) ─────────────────────────────────────────
 *
 * ผู้ใช้สั่ง 24 พ.ย. 2569 — ปุ่มสีฟ้าต่อจากปุ่มออกงาน + หน้าต่างลงเวลา OT
 */
console.log('\n⑯ ลงเวลาทำงานล่วงเวลา (OT)');

const clockOtSrc = readFileSync(join(ROOT, 'src', 'pages', 'ClockPage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/id="clock-ot-btn"[\s\S]{0,80}?ทำงานล่วงเวลา/.test(clockOtSrc),
  'ClockPage: มีปุ่ม "ทำงานล่วงเวลา"');
{
  const outBtn = clockOtSrc.indexOf('clock-btn-out');
  const otBtn = clockOtSrc.indexOf('id="clock-ot-btn"');
  check(outBtn > -1 && otBtn > outBtn, 'ปุ่มทำงานล่วงเวลาอยู่ต่อจากปุ่มออกงาน',
    `ตำแหน่ง: out=${outBtn} ot=${otBtn}`);
}
check(/\.clock-ot-btn \{[\s\S]{0,120}?background: #2563eb/.test(clockOtSrc), 'ปุ่มเป็นสีฟ้า');
check(/v-if="otOpen" title="⏱ ลงเวลาทำงานล่วงเวลา"/.test(clockOtSrc), 'มีหน้าต่าง "ลงเวลาทำงานล่วงเวลา"');
check(/id="ot-in-btn"/.test(clockOtSrc) && /id="ot-out-btn"/.test(clockOtSrc),
  'มีปุ่ม "ลงเวลาทำงานล่วงเวลา" และ "ลงเวลาออกงานล่วงเวลา"');
check(/api\.post\('\/time\/overtime', payload\)/.test(clockOtSrc), 'เรียก POST /time/overtime');
check(/const isWeekend = computed/.test(clockOtSrc) && /dow === 0 \|\| dow === 6/.test(clockOtSrc),
  'ตรวจวันหยุดเสาร์–อาทิตย์ในหน้าเว็บด้วย');
check(/v-if="canViewAll && stats" class="card" id="clock-ot-card"/.test(clockOtSrc),
  'มีการ์ด "ทำงานล่วงเวลา" แสดงรายชื่อ');
check(/stats\.overtime/.test(clockOtSrc), 'การ์ดอ่านรายชื่อจาก stats.overtime');
check(/r\.ot_in \? UI\.time\(r\.ot_in\)/.test(clockOtSrc), 'ตารางบันทึกเวลาแสดงช่วง OT');

/* หน้าแรก (ยินดีต้อนรับ + กล่องลงเวลา) ต้องมีปุ่ม/หน้าต่าง/การ์ดเช่นกัน */
const homeSrc = readFileSync(join(ROOT, 'src', 'pages', 'HomePage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/id="home-clock-ot"[\s\S]{0,80}?ทำงานล่วงเวลา/.test(homeSrc),
  'HomePage: ปุ่ม "ทำงานล่วงเวลา" ต่อจากปุ่มออกงาน');
check(/id="home-ot-in-btn"/.test(homeSrc) && /id="home-ot-out-btn"/.test(homeSrc),
  'HomePage: หน้าต่าง OT มีปุ่มเข้า/ออกล่วงเวลา');
check(/key: 'overtime'/.test(homeSrc) && /⏱ ทำงานล่วงเวลาวันนี้/.test(homeSrc),
  'HomePage: มีการ์ด "ทำงานล่วงเวลา"');
check(/s\.overtime/.test(homeSrc), 'HomePage: การ์ดอ่านจาก /today-summary → overtime');

/* OT: ใช้พิกัด GPS เหมือนลงเวลาเข้างาน + ปุ่ม OT/ประวัติอยู่บรรทัดเดียวกัน (ผู้ใช้สั่ง 24 พ.ย. 2569) */
check(/const payload = \{ type \};[\s\S]{0,400}?payload\.lat = pos\.coords\.latitude/.test(clockOtSrc),
  'ClockPage: ลงเวลาเข้าล่วงเวลาขอพิกัด GPS');
check(/const payload = \{ type \};[\s\S]{0,400}?payload\.lat = pos\.coords\.latitude/.test(homeSrc),
  'HomePage: ลงเวลาเข้าล่วงเวลาขอพิกัด GPS');
check(/api\.post\('\/time\/overtime', payload\)/.test(clockOtSrc) && /api\.post\('\/time\/overtime', payload\)/.test(homeSrc),
  'ส่ง lat/lng ไปกับ POST /time/overtime (ทั้งสองหน้า)');
check(/<span class="home-clock-extra">[\s\S]{0,400}?id="home-clock-ot"[\s\S]{0,400}?home-clock-history/.test(homeSrc),
  'ปุ่มทำงานล่วงเวลา + ดูประวัติ อยู่ในบล็อกเดียวกัน (บรรทัดเดียวกัน)');
check(/\.home-clock-extra \{[\s\S]{0,140}?flex-wrap: nowrap/.test(homeSrc),
  'บล็อกนั้นไม่ตัดบรรทัด (nowrap)');
check(/\.home-clock \{[\s\S]{0,80}?max-width: 430px/.test(homeSrc),
  'ขยายกล่องลงเวลาให้ปุ่ม 4 ตัวอยู่บรรทัดเดียวกัน (max-width 430px)');
check(/\.home-clock-btns \{[\s\S]{0,80}?flex-wrap: nowrap/.test(homeSrc),
  'แถวปุ่มลงเวลาไม่ตัดบรรทัด (nowrap)');

/* ลงเวลาเข้างานแล้วยังไม่ออกงาน → กด OT ไม่ได้ (ผู้ใช้สั่ง 24 พ.ย. 2569) */
const opsSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'ops.js'), 'utf8');
check(/rec\.clock_in && !rec\.clock_out[\s\S]{0,160}?กรุณาลงเวลาออกงานก่อน/.test(opsSrc),
  'เซิร์ฟเวอร์: ยังไม่ออกงาน → ปฏิเสธการลงเวลาล่วงเวลา (403)');
check(/const otInBlocked = computed/.test(clockOtSrc) &&
      /:disabled="isWeekend \|\| otInBlocked \|\| !!otIn/.test(clockOtSrc),
  'ClockPage: ปุ่มลงเวลาเข้าล่วงเวลาถูกปิดเมื่อยังไม่ออกงาน');
check(/const otInBlocked = computed/.test(homeSrc) &&
      /:disabled="otWeekend \|\| otInBlocked \|\| !!otIn/.test(homeSrc),
  'HomePage: ปุ่มลงเวลาเข้าล่วงเวลาถูกปิดเมื่อยังไม่ออกงาน');
check(/กรุณาลงเวลาออกงานก่อน จึงจะลงเวลาทำงานล่วงเวลาได้/.test(clockOtSrc) &&
      /กรุณาลงเวลาออกงานก่อน จึงจะลงเวลาทำงานล่วงเวลาได้/.test(homeSrc),
  'ทั้งสองหน้าแจ้งเหตุผลให้ลงเวลาออกงานก่อน');

/* ── ⑰ หัวเว็บ: โลโก้ สพป.แพร่ เขต 2 + ลิงก์เว็บไซต์หลัก ───────────────────
 *
 * ผู้ใช้สั่ง 24 พ.ย. 2569 — อยู่ในกลุ่มเดียวกับโลโก้ P2-SMART กดแล้วเปิดแท็บใหม่
 */
console.log('\n⑰ หัวเว็บ: โลโก้และลิงก์เว็บไซต์หลัก สพป.แพร่ เขต 2');

const appSrc = readFileSync(join(ROOT, 'src', 'App.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/id="brand-main-site"/.test(appSrc), 'App.vue: มีบล็อกโลโก้/ลิงก์เว็บไซต์หลัก');
check(/href="https:\/\/www\.phrae2\.go\.th\/"/.test(appSrc), 'ลิงก์ไปที่ https://www.phrae2.go.th/');
check(/target="_blank"/.test(appSrc) && /rel="noopener noreferrer"/.test(appSrc),
  'เปิดแท็บใหม่ (target=_blank + rel noopener)');
check(/src="\/phrae2-logo\.png"/.test(appSrc), 'ใช้รูป /phrae2-logo.png (runtime URL จาก public/)');
check(/phrae2\.go\.th<\/span>/.test(appSrc) && /เว็บไซต์หลัก สพป\.แพร่ เขต 2/.test(appSrc),
  'มีข้อความ "phrae2.go.th เว็บไซต์หลัก สพป.แพร่ เขต 2"');
{
  const after = appSrc.indexOf('brand-sub');
  const ext = appSrc.indexOf('id="brand-main-site"');
  check(after > -1 && ext > after, 'วางต่อจากโลโก้ P2-SMART (ในกลุ่ม .brand เดียวกัน)',
    `ตำแหน่ง: brand-sub=${after} ext=${ext}`);
}
check(existsSync(join(ROOT, 'public', 'phrae2-logo.png')), 'มีไฟล์ public/phrae2-logo.png');
check(/\.brand-ext-logo \{[\s\S]{0,160}?object-fit: contain/.test(appSrc), 'โลโก้ถูกจัดขนาดพอดี (object-fit: contain)');
check(!/brand-ext:hover \.brand-ext-domain \{ text-decoration: underline/.test(appSrc),
  'ไม่ขีดเส้นใต้เมื่อเอาเมาส์วาง (ผู้ใช้สั่ง 24 พ.ย. 2569)');
check(/\.brand-ext-text \{[\s\S]{0,120}?gap: 4px/.test(appSrc),
  'มีช่องว่างระหว่างบรรทัด "phrae2.go.th" กับ "เว็บไซต์หลัก…"');

/* ── ⑱ ประเภทการลา "ลาบวช" (ผู้ใช้สั่ง 25 พ.ย. 2569) ─────────────────────
 *
 * เพิ่มตัวเลือกในช่อง "เรื่อง" ของฟอร์มยื่นคำลา (ทั้ง 2 ฟอร์ม) แล้วต้องไปครบทุกที่
 * ที่แยกประเภทการลา — ไม่งั้นวันลาบวชจะหายจากสถิติ/ใบลา
 */
console.log('\n⑱ ประเภทการลา "ลาบวช"');

const leaveFormSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveForm.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
const leaveDocSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveDoc.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
const leaveReviewSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveReview.vue'), 'utf8');
const leaveStatsSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveStats.vue'), 'utf8');
const leaveExportSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveStatsExport.vue'), 'utf8');
const opsLeaveSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8');

check(/const BASE_TYPES = \['ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร'\]/.test(leaveFormSrc),
  'LeaveForm: ช่อง "เรื่อง" เหลือ 3 ประเภท (ป่วย/กิจ/คลอด)');
check(!/BASE_TYPES = \[[^\]]*'(ลาบวช|การลาไปช่วยเหลือภริยาที่คลอดบุตร)'/.test(leaveFormSrc),
  'LeaveForm: เอาตัวเลือก "ลาบวช" และ "ช่วยเหลือภริยา" ออกแล้ว (ผู้ใช้สั่ง 27 พ.ย. 2569)');
check(/const TYPES = computed\(\(\) => \{[\s\S]{0,220}?!BASE_TYPES\.includes\(t\)/.test(leaveFormSrc),
  'LeaveForm: เปิดแก้ไขคำขอเก่าที่ยังใช้ประเภทเดิมได้ (ไม่เปลี่ยนประเภทให้เอง)');
check(/f\.value\.leave_type === 'ลาบวช'/.test(leaveFormSrc),
  'LeaveForm: คำขอเก่าประเภทลาบวชยังมีช่อง "เนื่องจาก"');
check(/\{ label: 'บวช'[\s\S]{0,120}?usedOf\('ลาบวช'\)/.test(leaveFormSrc),
  'LeaveForm: ตารางสถิติในฟอร์มยังแสดงแถว "บวช" เมื่อมีข้อมูล/กำลังแก้ไข');
check(/\['ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร', 'การลาไปช่วยเหลือภริยาที่คลอดบุตร', 'ลาบวช'\]/.test(opsLeaveSrc),
  'เซิร์ฟเวอร์: /leave-stats ยังนับประเภทเดิม (ข้อมูลย้อนหลัง)');
check(/\['ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร', 'การลาไปช่วยเหลือภริยาที่คลอดบุตร', 'ลาบวช'\]/.test(leaveReviewSrc),
  'หน้าตรวจสอบคำขอลา: ยังมีคอลัมน์ของประเภทเดิม');
check(/t === 'ลาบวช'\) return HEAD\.monk/.test(leaveReviewSrc),
  'หน้าตรวจสอบคำขอลา: หัวคอลัมน์ของลาบวช = "บวช"');
check(/r\.value\.leave_type === 'ลาบวช'/.test(leaveDocSrc),
  'ใบลา: แสดง "เนื่องจาก" ของลาบวชด้วย');
check(/<td style="text-align: left">บวช<\/td>/.test(leaveDocSrc),
  'ใบลา: ตารางสถิติมีแถว "บวช"');
check(/u\.monk \+= d/.test(leaveStatsSrc) && /ลาบวช \(วัน\)/.test(leaveStatsSrc),
  'หน้าสถิติการลา: นับและแสดงคอลัมน์ "ลาบวช (วัน)"');
check(/u\.monk \+= d/.test(leaveExportSrc) && /'ลาบวช \(วัน\)'/.test(leaveExportSrc),
  'ไฟล์ Excel สถิติการลา: มีคอลัมน์ "ลาบวช (วัน)"');

/* ⑱.๑ ประเภทเดิม "ช่วยเหลือภริยา" — เอาออกจากช่อง "เรื่อง" แต่ยังรองรับข้อมูลย้อนหลัง */
const ASSIST = 'การลาไปช่วยเหลือภริยาที่คลอดบุตร';
check(!new RegExp(`BASE_TYPES = \\[[^\\]]*'${ASSIST}'`).test(leaveFormSrc),
  'LeaveForm: ไม่มีตัวเลือก "การลาไปช่วยเหลือภริยาที่คลอดบุตร" ในช่อง "เรื่อง" แล้ว');
check(/const assist = 'การลาไปช่วยเหลือภริยาที่คลอดบุตร'[\s\S]{0,200}?usedOf\(assist\) > 0/.test(leaveFormSrc),
  'LeaveForm: ยังแสดงแถว "ช่วยเหลือภริยา" เมื่อเคยใช้/กำลังแก้ไขคำขอเก่า');
check(new RegExp(`'ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร', '${ASSIST}', 'ลาบวช'`).test(opsLeaveSrc),
  'เซิร์ฟเวอร์: /leave-stats นับ "การลาไปช่วยเหลือภริยาที่คลอดบุตร" (ข้อมูลย้อนหลัง)');
check(new RegExp(`'ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร', '${ASSIST}', 'ลาบวช'`).test(opsLeaveSrc.split('leave-last')[1] || ''),
  'เซิร์ฟเวอร์: "ลาครั้งสุดท้าย" นับประเภทนี้ด้วย');
check(new RegExp(`'ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร', '${ASSIST}', 'ลาบวช'`).test(leaveReviewSrc),
  'หน้าตรวจสอบคำขอลา: มีคอลัมน์ "ช่วยเหลือภริยา"');
check(/t === 'การลาไปช่วยเหลือภริยาที่คลอดบุตร'\) return HEAD\.assist/.test(leaveReviewSrc),
  'หน้าตรวจสอบคำขอลา: หัวคอลัมน์ = "ช่วยเหลือภริยา"');
check(/<td style="text-align: left">ช่วยเหลือภริยา<\/td>/.test(leaveDocSrc),
  'ใบลา: ตารางสถิติมีแถว "ช่วยเหลือภริยา"');
check(/u\.assist \+= d/.test(leaveStatsSrc) && /ช่วยเหลือภริยา \(วัน\)/.test(leaveStatsSrc),
  'หน้าสถิติการลา: นับและแสดงคอลัมน์ "ช่วยเหลือภริยา (วัน)"');
check(/u\.assist \+= d/.test(leaveExportSrc) && /'ช่วยเหลือภริยา \(วัน\)'/.test(leaveExportSrc),
  'ไฟล์ Excel สถิติการลา: มีคอลัมน์ "ช่วยเหลือภริยา (วัน)"');

/* ── ⑲ ฟอร์มไปราชการของสถานศึกษา: เรื่อง = "ขออนุญาตเดินทางไปราชการในราชอาณาจักร" ──
 *
 * ผู้ใช้สั่ง 25 พ.ย. 2569 — ต้องตรงกับหัวแบบฟอร์มและใบลา (TravelDoc)
 */
console.log('\n⑲ ฟอร์มไปราชการ (สถานศึกษา): ชื่อเรื่อง');

const travelFormSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelForm.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
check(/isSchoolScope \? 'ขออนุญาตเดินทางไปราชการในราชอาณาจักร' : 'ขออนุมัติ\/อนุญาตเดินทางไปราชการ'/
  .test(travelFormSrc), 'ช่อง "เรื่อง" ของสถานศึกษาใช้ชื่อใหม่ (สพป. คงเดิม)');
check(/title:[\s\S]{0,200}?isSchoolScope\.value \? 'ขออนุญาตเดินทางไปราชการในราชอาณาจักร'/
  .test(travelFormSrc), 'ชื่อเรื่องที่บันทึกของสถานศึกษาใช้ชื่อใหม่ด้วย');
{
  const docSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelDoc.vue'), 'utf8');
  check(/reqIsSchool \? 'ขออนุญาตเดินทางไปราชการในราชอาณาจักร'/.test(docSrc),
    'ใบลา (TravelDoc) ใช้ชื่อเรื่องเดียวกัน → ฟอร์มกับใบลาตรงกัน');
}

/* ── ⑳ ผู้บังคับบัญชาขั้นต้นเลือกผู้อนุมัติ (ผู้ใช้สั่ง 26 พ.ย. 2569) ──────────
 *
 * ในหน้าต่างพิจารณาคำขอไปราชการ (ขั้นควรอนุญาต) ต้องเลือกผู้อนุมัติได้
 * รายชื่อมาจากหน้า ⊛ กำหนดผู้อนุมัติไปราชการ (คอลัมน์ผู้อนุมัติ)
 * และคนที่เลือกเป็นผู้อนุมัติขั้นสุดท้ายของคำขอใบนั้น
 */
console.log('\n⑳ ผู้บังคับบัญชาขั้นต้นเลือกผู้อนุมัติ');

const decideSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelDecide.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
const travelPageSrc = readFileSync(join(ROOT, 'src', 'pages', 'TravelPage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
const tripsBackend = readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8');
const approvalsSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'approvals.js'), 'utf8');
const dbSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');

check(/showFinalApprover = computed\(\(\) => props\.mode === 'level1'\)/.test(decideSrc),
  'หน้าต่างพิจารณา: แสดงตัวเลือกผู้อนุมัติเฉพาะขั้นก่อนผู้อนุมัติ (สาย สพป. ขั้น 1 · สายสถานศึกษา ขั้น 2)');
check(/id="travel-final-approver"/.test(decideSrc), 'มี dropdown เลือกผู้อนุมัติ (#travel-final-approver)');
check(/api\.get\('\/travel\/final-approvers'\)/.test(decideSrc), 'ดึงรายชื่อจาก GET /travel/final-approvers');
check(/final_approver_id: showFinalApprover\.value \? Number\(finalApproverId\.value\) \|\| 0 : 0/.test(decideSrc),
  'ส่ง final_approver_id กลับไปกับผลการพิจารณา');
check(/finalApprovers\.value\.length && !finalApproverId\.value/.test(decideSrc),
  'ต้องเลือกผู้อนุมัติก่อนยืนยัน (เมื่อมีรายชื่อให้เลือก)');
check(/body\.final_approver_id = Number\(out\.final_approver_id\)/.test(travelPageSrc),
  'TravelPage: ส่ง final_approver_id ไปกับ PUT /travel/:id/approve');
check(/Number\(r\.final_approver_id\) && next === finalLv/.test(travelPageSrc),
  'TravelPage: ปุ่มอนุมัติขั้นสุดท้ายเป็นของคนที่ถูกเลือกเท่านั้น');
check(/router\.get\('\/travel\/final-approvers'/.test(tripsBackend),
  'เซิร์ฟเวอร์: มี endpoint รายชื่อผู้อนุมัติให้เลือก');
check(/final_approver_id/.test(tripsBackend) && /UPDATE travel_requests SET final_approver_id = \?/.test(tripsBackend),
  'เซิร์ฟเวอร์: บันทึก final_approver_id ตอนผู้บังคับบัญชาขั้นต้นเลือก');
check(/final_approver_id/.test(approvalsSrc) && /travelFinalApproverCandidates/.test(approvalsSrc),
  'approvals: สายของคำขอใช้คนที่เลือก + มีรายชื่อตัวเลือก');
check(/final_approver_id/.test(dbSrc), 'ฐานข้อมูล: มีคอลัมน์ travel_requests.final_approver_id');

/* ── ㉑ ผู้ตรวจสอบเลือกผู้บังคับบัญชาขั้นต้น (ผู้ใช้สั่ง 26 พ.ย. 2569) ──────────
 *
 * สายสถานศึกษา ขั้นที่ 1 (ผู้ตรวจสอบ) → หน้าต่าง "⊙ เสนอเรื่อง…" ต้องมี "เสนอเรื่องถึง"
 * รายชื่อมาจากคอลัมน์ "ผู้บังคับบัญชาขั้นต้น" ของหน้า ⊛ กำหนดผู้อนุมัติไปราชการ
 * คนที่เลือกเป็นผู้บังคับบัญชาขั้นต้น (ขั้นที่ 2) ของคำขอใบนั้น
 */
console.log('\n㉑ ผู้ตรวจสอบเลือกผู้บังคับบัญชาขั้นต้น');

check(/showSupervisorPicker = computed\(\(\) => props\.mode === 'forward' && isSchool\.value\)/.test(decideSrc),
  'หน้าต่างเสนอเรื่อง: แสดงตัวเลือกเฉพาะขั้นผู้ตรวจสอบ (สายสถานศึกษา)');
check(/id="travel-supervisor"/.test(decideSrc), 'มี dropdown "เสนอเรื่องถึง" (#travel-supervisor)');
check(/api\.get\('\/travel\/supervisor-candidates'\)/.test(decideSrc), 'ดึงรายชื่อจาก GET /travel/supervisor-candidates');
check(/chosen_supervisor_id: showSupervisorPicker\.value \? Number\(supervisorId\.value\) \|\| 0 : 0/.test(decideSrc),
  'ส่ง chosen_supervisor_id กลับไปกับผลการพิจารณา');
check(/supervisors\.value\.length && !supervisorId\.value/.test(decideSrc),
  'ต้องเลือกผู้บังคับบัญชาขั้นต้นก่อนยืนยัน (เมื่อมีรายชื่อให้เลือก)');
check(/body\.chosen_supervisor_id = Number\(out\.chosen_supervisor_id\)/.test(travelPageSrc),
  'TravelPage: ส่ง chosen_supervisor_id ไปกับ PUT /travel/:id/approve');
check(/Number\(r\.chosen_supervisor_id\) && next === 2/.test(travelPageSrc),
  'TravelPage: ปุ่มอนุมัติขั้นที่ 2 เป็นของคนที่ผู้ตรวจสอบเลือก');
check(/router\.get\('\/travel\/supervisor-candidates'/.test(tripsBackend),
  'เซิร์ฟเวอร์: มี endpoint รายชื่อผู้บังคับบัญชาขั้นต้น');
check(/UPDATE travel_requests SET chosen_supervisor_id = \?/.test(tripsBackend),
  'เซิร์ฟเวอร์: บันทึก chosen_supervisor_id ตอนผู้ตรวจสอบเลือก');
check(/travelSupervisorCandidates/.test(approvalsSrc) && /chosen_supervisor_id/.test(approvalsSrc),
  'approvals: สายของคำขอใช้ผู้บังคับบัญชาที่เลือก');
check(/chosen_supervisor_id/.test(dbSrc), 'ฐานข้อมูล: มีคอลัมน์ travel_requests.chosen_supervisor_id');

/* ── ㉓ เลขหนังสือสถานศึกษา = ค่าเดียวกันทั้งโรงเรียน (ผู้ใช้สั่ง 26 พ.ย. 2569) ──
 *
 * เดิม GET /document-staff/school-prefix ตอบค่าว่างให้คนที่ไม่ใช่เจ้าหน้าที่สารบัญ
 * → ผู้ใช้คนอื่นในโรงเรียนเดียวกันลงทะเบียนหนังสือส่งแล้วได้เลขคนละชุด
 */
console.log('\n㉓ เลขหนังสือสถานศึกษาใช้ร่วมกันทั้งโรงเรียน');

const adminRouteSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
const prefixGet = adminRouteSrc.slice(
  adminRouteSrc.indexOf("router.get('/document-staff/school-prefix'"),
  adminRouteSrc.indexOf("router.put('/document-staff/school-prefix'"),
);
check(prefixGet.length > 0, 'เซิร์ฟเวอร์: มี GET /document-staff/school-prefix');
check(!/isClerk/.test(prefixGet), 'GET เลขหนังสือไม่เช็ค isClerk แล้ว (ทุกคนในโรงเรียนอ่านได้)');
check(/school_doc_prefix WHERE school_code = \?/.test(prefixGet), 'อ่านค่าจากตาราง school_doc_prefix ตามรหัสโรงเรียน');
{
  const putSrc = adminRouteSrc.slice(adminRouteSrc.indexOf("router.put('/document-staff/school-prefix'"));
  check(/document_staff WHERE staff_type = \? AND user_id = \? AND school_code = \?/.test(putSrc),
    'PUT ยังจำกัดสิทธิ์เจ้าหน้าที่สารบัญเท่านั้น');
}

/* ── ㉔ ช่องเลขรันหลัง "/" ของหนังสือส่งสถานศึกษา พิมพ์แก้ได้ (ผู้ใช้สั่ง 26 พ.ย. 2569) ── */
console.log('\n㉔ หนังสือส่งสถานศึกษา: ช่องเลขรันท้าย "/" พิมพ์แก้ได้');

const outFormSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsOutgoingFormModal.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
check(/id="df-outgoing-no-school"/.test(outFormSrc), 'ช่องเลขรันมี id (#df-outgoing-no-school)');
{
  const i = outFormSrc.indexOf('id="df-outgoing-no-school"');
  const block = outFormSrc.slice(i, i + 320);
  check(!/readonly/.test(block), 'ช่องเลขรันไม่ถูกล็อก readonly แล้ว');
  check(/v-model="noSchool"/.test(block), 'ผูกค่ากับ noSchool (บันทึกไปกับเลขที่หนังสือ)');
  check(/noSchool\.value\.trim\(\) \|\| '1'/.test(outFormSrc), 'เลขที่หนังสือใช้ค่าที่พิมพ์ (ว่าง = 1)');
}

/* ── ㉕ โปรไฟล์ของฉัน: แก้ไขรูปโปรไฟล์ได้ (ผู้ใช้สั่ง 26 พ.ย. 2569) ───────── */
console.log('\n㉕ โปรไฟล์ของฉัน: แก้ไขรูปโปรไฟล์');

const profileSrc = readFileSync(join(ROOT, 'src', 'components', 'auth', 'ProfileModal.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
const uploadsSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'uploads.js'), 'utf8');

check(/id="pf-photo"/.test(profileSrc), 'มีช่องเลือกไฟล์รูปโปรไฟล์ (#pf-photo)');
check(/เปลี่ยนรูปโปรไฟล์/.test(profileSrc), 'มีปุ่ม/ป้าย "เปลี่ยนรูปโปรไฟล์"');
check(/function onPhotoPick/.test(profileSrc) && /URL\.createObjectURL\(file\)/.test(profileSrc),
  'แสดงตัวอย่างรูปที่เลือกทันที (preview)');
check(/id="pf-photo-preview"/.test(profileSrc), 'มีกรอบตัวอย่างรูปโปรไฟล์');
check(/if \(photo\.value\) fd\.append\('photo', photo\.value\)/.test(profileSrc),
  'ส่งไฟล์รูปไปกับ PUT /auth/profile');
check(/const stamp = Date\.now\(\)\.toString\(36\)/.test(uploadsSrc) &&
      /`\$\{citizenId\}_\$\{kind\}_\$\{stamp\}\$\{ext\.toLowerCase\(\)\}`/.test(uploadsSrc),
  'เซิร์ฟเวอร์: ตั้งชื่อไฟล์รูปใหม่ทุกครั้ง (ไม่ติดแคชรูปเก่า)');

/* ── ㉖ เลขที่เอกสารพิมพ์เองได้ (ผู้ใช้สั่ง 26 พ.ย. 2569) ───────────────────
 *
 *   ▼ ลงทะเบียนรับหนังสือ   → เลขหนังสือรับพิมพ์เองได้ + ครั้งถัดไปรันต่อ
 *   ▭ ลงทะเบียนคำสั่ง        → <เลข>/<ปี พ.ศ.> พิมพ์เองได้ + ครั้งถัดไปรันต่อ
 *   ▭ ลงทะเบียนเกียรติบัตร  → เลขที่ <เลข>/<ปี พ.ศ.> พิมพ์เองได้ + ครั้งถัดไปรันต่อ
 */
console.log('\n㉖ เลขที่เอกสารพิมพ์เองได้');

const inFormSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsIncomingFormModal.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
const simpleFormSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsFormModal.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');

{
  const i = inFormSrc.indexOf('id="if-reg-no"');
  const block = inFormSrc.slice(i, i + 320);
  check(i > -1 && !/disabled/.test(block), 'ลงทะเบียนรับหนังสือ: ช่องเลขหนังสือรับพิมพ์ได้ (ไม่ disabled)');
  check(/v-model="regNo"/.test(block), 'ช่องเลขหนังสือรับผูกกับ regNo');
}
check(/id="df-doc-no-main"/.test(simpleFormSrc), 'คำสั่ง/เกียรติบัตร: มีช่องพิมพ์เลข (#df-doc-no-main)');
check(/`\$\{n\}\/\$\{yearSuffix\.value\}`/.test(simpleFormSrc), 'คำสั่ง: ประกอบเลขเป็น <เลข>/<ปี พ.ศ.>');
check(/`เลขที่ \$\{n\}\/\$\{yearSuffix\.value\}`/.test(simpleFormSrc), 'เกียรติบัตร: ประกอบเลขเป็น เลขที่ <เลข>/<ปี พ.ศ.>');
check(/fd\.append\('doc_no', finalDocNo\.value\)/.test(simpleFormSrc), 'ส่งเลขที่พิมพ์เองไปกับฟอร์ม');
check(/const docYear = ref\(''\)/.test(simpleFormSrc), 'แก้ไขเอกสารเก่า: คงปี พ.ศ. เดิมไว้ (ไม่เปลี่ยนปี)');
check(/normalizeYearDocNo\(/.test(adminRouteSrc) && /b\.doc_type === 'order'/.test(adminRouteSrc),
  'เซิร์ฟเวอร์: คำสั่ง/เกียรติบัตรใช้เลขที่ผู้ใช้พิมพ์ (ถ้าส่งมา)');
{
  const certLine = adminRouteSrc.slice(adminRouteSrc.indexOf("if (b.doc_type === 'certificate')"));
  check(/nextCertificateDocNo\(\)/.test(certLine.slice(0, 120)),
    'หนังสือรับรอง: ยังรันอัตโนมัติเหมือนเดิม');
}

/* ── ㉗ ส่งกลับคำขอไปราชการเพื่อให้แก้ไข (ผู้ใช้สั่ง 26 พ.ย. 2569) ────────── */
console.log('\n㉗ ส่งกลับคำขอไปราชการเพื่อแก้ไข');

const travelPageSrc2 = travelPageSrc;
check(existsSync(join(ROOT, 'src', 'components', 'ui', 'TravelReturnModal.vue')),
  'มีหน้าต่างกรอกเหตุผลส่งกลับ (TravelReturnModal.vue)');
check(/id="travel-return-btn"/.test(travelPageSrc2), 'มีปุ่ม "ส่งกลับเพื่อแก้ไข" ในรายการ');
check(/function canReturn\(r\)[\s\S]{0,220}?requestIsSchool\(r\)[\s\S]{0,80}?nextLevel\(r\) === 1/.test(travelPageSrc2),
  'ปุ่มแสดงเฉพาะผู้ตรวจสอบ (ขั้นที่ 1 สายสถานศึกษา)');
check(/api\.put\(`\/travel\/\$\{props\.record\.id\}\/return`/.test(
  readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelReturnModal.vue'), 'utf8')),
  'หน้าต่างส่งกลับเรียก PUT /travel/:id/return');
check(/status === 'returned'/.test(travelPageSrc2) && /canEditTravel[\s\S]{0,260}?'returned'/.test(travelPageSrc2),
  'ผู้ยื่นแก้ไขคำขอที่ถูกส่งกลับได้');
check(/r\.status === 'returned' && r\.revision_note/.test(travelPageSrc2),
  'แสดงเหตุผลที่ให้แก้ไขในรายการ');
check(/status === 'returned' && record\.revision_note/.test(
  readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelForm.vue'), 'utf8')),
  'ฟอร์มแก้ไขแสดงเหตุผลที่ให้แก้ไข');
check(/router\.put\('\/travel\/:id\/return'/.test(tripsBackend), 'เซิร์ฟเวอร์: มี PUT /travel/:id/return');
check(/travel_requests SET status = 'returned', revision_note = \?/.test(tripsBackend),
  'เซิร์ฟเวอร์: บันทึกสถานะ returned + เหตุผล');
check(/resubmitted: resubmit/.test(tripsBackend) &&
      /travel_requests SET status = 'pending', revision_note = NULL/.test(tripsBackend),
  'เซิร์ฟเวอร์: ผู้ยื่นแก้ไขแล้วกลับเข้าสายอนุมัติ (pending)');
check(/revision_note/.test(dbSrc) && /returned_at/.test(dbSrc), 'ฐานข้อมูล: มีคอลัมน์ revision_note/returned_at');

/* ── ㉘ "เรียนเสนอ" ของบันทึกข้อความ — ดึงจากหน้า + เพิ่มเจ้าหน้าที่ (ลำดับขั้น) (ผู้ใช้สั่ง 27 พ.ย. 2569) ── */
console.log('\n㉘ บันทึกข้อความ: ตัวเลือก "เรียนเสนอ" จากลำดับขั้นที่กำหนด');

const memoDecideSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'MemoDecide.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
check(/const perMap = \(d\.perPerson \|\| \{\}\)\[level\] \|\| \{\}/.test(memoDecideSrc),
  'MemoDecide: ดึงรายชื่อจาก perPerson (หน้า + เพิ่มเจ้าหน้าที่) ตามขั้น');
check(/const ownId = Number\(perMap\[String\(m\.value\.user_id\)\]\) \|\| 0/.test(memoDecideSrc),
  'MemoDecide: ผู้อนุมัติของ "ผู้จัดทำ" มาก่อน');
check(/for \(const v of Object\.values\(perMap\)\)/.test(memoDecideSrc),
  'MemoDecide: รวมทุกคนที่ถูกกำหนดในคอลัมน์ขั้นนั้น');
check(/ids = \[\.\.\.new Set\(ids\)\]/.test(memoDecideSrc), 'MemoDecide: ตัดรายชื่อซ้ำ');
check(/async function memoLevelCandidates\(level\)/.test(tripsBackend),
  'เซิร์ฟเวอร์: มีรายชื่อผู้ที่ถูกกำหนดในขั้นนั้น (memoLevelCandidates)');
check(/memoLevelIds\(row, 2\)\), \.\.\.\(await memoLevelCandidates\(2\)\)/.test(tripsBackend),
  'เซิร์ฟเวอร์: ตรวจสิทธิ์ขั้นที่ 2 = สายผู้จัดทำ + ทุกคนที่กำหนดไว้');
check(/next_approver_id/.test(tripsBackend) && /notifyMemoForwarded\(id, nextApproverId/.test(tripsBackend),
  'เซิร์ฟเวอร์: เลือกคนไหนก็ส่งเรื่อง/แจ้งเตือนไปที่คนนั้น');

/* หน้าบันทึกข้อความ: ปุ่มอนุมัติต้องโผล่ให้ผู้อนุมัติรายคน + ผู้ที่ถูกเลือก (ให้ตรงกับเซิร์ฟเวอร์) */
const memosPageSrc = readFileSync(join(ROOT, 'src', 'pages', 'MemosPage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
check(/const perPerson = ref\(\{ 1: \{\}, 2: \{\}, 3: \{\} \}\)/.test(memosPageSrc),
  'MemosPage: เก็บลำดับขั้นรายบุคคล (perPerson) จาก API');
check(/const perId = Number\(\(\(perPerson\.value\[next\] \|\| \{\}\)\[String\(m\.user_id\)\]\) \|\| 0\)/.test(memosPageSrc),
  'MemosPage: ปุ่มอนุมัติโผล่ให้ผู้อนุมัติรายคนของผู้จัดทำ');
check(/Number\(m\.next_approver_id\) === Number\(Auth\.user\?\.id\)/.test(memosPageSrc),
  'MemosPage: ผู้ที่ถูก "เรียนเสนอ" เจาะจงเห็นปุ่มอนุมัติ');

/* ── ㉙ ผู้ยื่นคำขอไปราชการ (สพป.) เลือกผู้บังคับบัญชาขั้นต้นเอง (ผู้ใช้สั่ง 30 พ.ย. 2569) ── */
console.log('\n㉙ ฟอร์มไปราชการ (สพป.): เลือกผู้บังคับบัญชาขั้นต้น');

const travelFormSrc2 = readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelForm.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
check(/id="tf-supervisor"/.test(travelFormSrc2), 'ฟอร์มมีช่องเลือกผู้บังคับบัญชาขั้นต้น (#tf-supervisor)');
check(/api\.get\('\/travel\/supervisor-candidates'\)/.test(travelFormSrc2),
  'ดึงรายชื่อจาก GET /travel/supervisor-candidates (คอลัมน์ผู้บังคับบัญชาขั้นต้น)');
check(/v-if="!isSchoolScope"/.test(travelFormSrc2), 'แสดงเฉพาะฟอร์มของเจ้าหน้าที่ สพป.');
check(/chosen_supervisor_id: isSchoolScope\.value \? '' : \(Number\(v\.chosen_supervisor_id\) \|\| 0\)/.test(travelFormSrc2),
  'ส่ง chosen_supervisor_id ไปกับคำขอ');
{
  const docIdx = travelFormSrc2.indexOf('เอกสารต้นเรื่อง');
  const supIdx = travelFormSrc2.indexOf('id="tf-supervisor"');
  check(docIdx > -1 && supIdx > docIdx, 'ช่องนี้อยู่ต่อจากส่วน "เอกสารต้นเรื่อง"',
    `ตำแหน่ง: doc=${docIdx} sup=${supIdx}`);
}
check(/Number\(r\.chosen_supervisor_id\) && next === 1/.test(travelPageSrc),
  'TravelPage: ปุ่มอนุมัติขั้นที่ 1 เป็นของคนที่ผู้ยื่นเลือก');
check(/chosen_supervisor_id/.test(tripsBackend) && /INSERT INTO travel_requests[\s\S]{0,200}?chosen_supervisor_id/.test(tripsBackend),
  'เซิร์ฟเวอร์: บันทึก chosen_supervisor_id ตอนยื่นคำขอ');
check(/travelSupervisorLevel/.test(approvalsSrc),
  'approvals: ขั้นผู้บังคับบัญชาขั้นต้นใช้คนที่เลือก (สพป. ขั้น 1 · สถานศึกษา ขั้น 2)');

/* ── ㉚ จองห้องประชุม: ตัวกรองห้องประชุม (ผู้ใช้สั่ง 30 พ.ย. 2569) ───────── */
console.log('\n㉚ จองห้องประชุม: ตัวกรองห้องประชุม');

const roomsPageSrc = readFileSync(join(ROOT, 'src', 'pages', 'RoomsPage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
check(/id="rb-room-filter"/.test(roomsPageSrc), 'มี dropdown กรองห้องประชุม (#rb-room-filter)');
check(/const roomFilter = ref\(''\)/.test(roomsPageSrc), 'มีสถานะตัวกรองห้องประชุม');
check(/const filteredBookings = computed\(\(\) =>/.test(roomsPageSrc), 'กรองรายการตามห้องที่เลือก');
check(/<option value="">ทุกห้องประชุม<\/option>/.test(roomsPageSrc), 'มีตัวเลือก "ทุกห้องประชุม"');
check(/:total="filteredBookings\.length"/.test(roomsPageSrc) &&
      /filteredBookings\.value\.slice\(start/.test(roomsPageSrc),
  'การแบ่งหน้า/ตารางใช้รายการที่กรองแล้ว');
check(/:bookings="filteredBookings"/.test(roomsPageSrc), 'มุมมองปฏิทินใช้รายการที่กรองแล้ว');
check(/watch\(roomFilter, \(\) => \{[\s\S]{0,120}?page\.value = pageCount\.value/.test(roomsPageSrc),
  'เปลี่ยนห้องที่กรองแล้วไปหน้าสุดท้าย');
check(/if \(roomFilter\.value\) rows = rows\.filter\(\(r\) => Number\(r\.room_id\) === Number\(roomFilter\.value\)\)/.test(roomsPageSrc),
  'ไฟล์ Excel เคารพตัวกรองห้องประชุม');

/* ── ㉛ จองห้องประชุม: แจ้ง "วันที่" ของรายการที่ชนเวลา + สรุปช่วงวันที่จอง (ผู้ใช้สั่ง 30 พ.ย. 2569) ── */
console.log('\n㉛ จองห้องประชุม: แสดงวันที่ของรายการที่ชน');

check(/function conflictDayText\(c\)/.test(roomsPageSrc) && /'วันที่ ' \+ dateRangeText\(c\)/.test(roomsPageSrc),
  'กล่องแจ้งเตือนชนเวลาแสดงวันที่ของรายการนั้นด้วย');
check(/\{\{ conflictDayText\(c\) \}\}/.test(roomsPageSrc), 'ตารางแจ้งเตือนเรียก conflictDayText()');
check(/id="rb-range-summary"/.test(roomsPageSrc), 'มีบรรทัดสรุปช่วงที่จอง (#rb-range-summary)');
check(/const bookingRangeDays = computed/.test(roomsPageSrc) && /const bookingRangeText = computed/.test(roomsPageSrc),
  'สรุปช่วงวันที่จองคำนวณจากวันที่ใช้–ถึงวันที่');

/* ── ㉜ เมนู "แจ้งเหตุ" (ผู้ใช้สั่ง 30 พ.ย. 2569) ───────────────────────── */
console.log('\n㉜ เมนูแจ้งเหตุ');

const menusSrc = readFileSync(join(ROOT, 'src', 'router', 'menus.js'), 'utf8');
const registrySrc = readFileSync(join(ROOT, 'src', 'views', 'registry.js'), 'utf8');
const incidentsPageSrc = readFileSync(join(ROOT, 'src', 'pages', 'IncidentsPage.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
const incidentFormSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'IncidentFormModal.vue'), 'utf8');
const incidentStaffSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'IncidentStaffModal.vue'), 'utf8');
const opsIncidentSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'ops.js'), 'utf8');

check(/\{ key: 'incidents', icon: '⚠', title: 'แจ้งเหตุ'/.test(menusSrc), 'เมนู "แจ้งเหตุ" ใช้ไอคอนแจ้งเตือน (⚠)');
{
  const schoolsIdx = menusSrc.indexOf("key: 'schools'");
  const incIdx = menusSrc.indexOf("key: 'incidents'");
  check(schoolsIdx > -1 && incIdx > schoolsIdx, 'อยู่ต่อจากเมนู "พิกัดโรงเรียน"',
    `ตำแหน่ง: schools=${schoolsIdx} incidents=${incIdx}`);
}
check(/const SCHOOL_ALLOWED = \['documents', 'incidents'\]/.test(menusSrc),
  'เจ้าหน้าที่สถานศึกษาเข้าเมนูแจ้งเหตุได้');
check(/incidents: \{ kind: 'vue', component: \(\) => import\('\.\.\/pages\/IncidentsPage\.vue'\) \}/.test(registrySrc),
  'registry: incidents → IncidentsPage.vue');
check(/รายการแจ้งเหตุ/.test(incidentsPageSrc) && /class="seg-btn"/.test(incidentsPageSrc),
  'หน้ามีแท็บ "รายการแจ้งเหตุ"');
check(/id="inc-create"[\s\S]{0,80}?แจ้งเหตุ/.test(incidentsPageSrc), 'มีปุ่ม "แจ้งเหตุ"');
check(/id="inc-staff"[\s\S]{0,80}?กำหนดเจ้าหน้าที่/.test(incidentsPageSrc), 'มีปุ่ม "กำหนดเจ้าหน้าที่"');
{
  // ผู้ใช้สั่ง 30 พ.ย. 2569: ปุ่มทั้งสองต้องอยู่นอกแท็บ (ก่อน template v-if="tab === 'list'")
  const createIdx = incidentsPageSrc.indexOf('id="inc-create"');
  const staffIdx = incidentsPageSrc.indexOf('id="inc-staff"');
  const tabTemplate = incidentsPageSrc.indexOf('v-if="tab === \'list\'"');
  check(createIdx > -1 && staffIdx > -1 && tabTemplate > staffIdx,
    'ปุ่มแจ้งเหตุ/กำหนดเจ้าหน้าที่ อยู่นอกแท็บ "รายการแจ้งเหตุ"',
    `ตำแหน่ง: create=${createIdx} staff=${staffIdx} tab=${tabTemplate}`);
}
check(/class="btn incident-blink"/.test(incidentsPageSrc), 'ปุ่มแจ้งเหตุใช้คลาสสีแดงกระพริบ');
check(/\.incident-blink \{[\s\S]{0,200}?animation: incident-blink/.test(incidentsPageSrc) &&
      /@keyframes incident-blink/.test(incidentsPageSrc), 'มี animation กระพริบของปุ่มเอง');
/* ผู้ใช้สั่ง 30 พ.ย. 2569: 👁️ เห็นเฉพาะเจ้าของ/admin/เจ้าหน้าที่ · ปุ่มกำหนดเจ้าหน้าที่เห็นเฉพาะ admin */
check(/function canViewRow\(r\) \{\s*return canManage\.value \|\| Number\(r\.user_id\) === myId\.value;/.test(incidentsPageSrc),
  'ปุ่ม 👁️ เห็นเฉพาะเจ้าของเรื่อง/admin/เจ้าหน้าที่');
check(/v-if="canViewRow\(r\)"[\s\S]{0,320}?👁️/.test(incidentsPageSrc), 'ปุ่ม 👁️ ใช้ canViewRow()');
check(/v-if="Auth\.isAdmin\(\)" id="inc-staff"/.test(incidentsPageSrc),
  'ปุ่ม "กำหนดเจ้าหน้าที่" เห็นเฉพาะ admin');
check(/api\.get\('\/incidents'/.test(incidentsPageSrc), 'หน้ารายการเรียก GET /incidents');
check(/id="inc-type"/.test(incidentFormSrc) && /id="inc-title"/.test(incidentFormSrc) &&
      /id="inc-date"/.test(incidentFormSrc), 'ฟอร์มแจ้งเหตุมีประเภท/เรื่อง/วันที่');
{
  // ผู้ใช้สั่ง 30 พ.ย. 2569: ประเภทอยู่ต่อจากวันที่ + ตัวเลือก 6 ด้าน (ข้อความตรงตามที่กำหนด)
  const dateIdx = incidentFormSrc.indexOf('id="inc-date"');
  const typeIdx = incidentFormSrc.indexOf('id="inc-type"');
  check(dateIdx > -1 && typeIdx > dateIdx, 'ช่องประเภทการแจ้งเหตุอยู่ต่อจาก "วันที่เกิดเหตุ"',
    `ตำแหน่ง: date=${dateIdx} type=${typeIdx}`);
  const TYPES6 = [
    'การคุ้มครองสิทธิเสรีภาพ และศักดิ์ศรีความเป็นมนุษย์ทางการศึกษา',
    'ความรุนแรง การคุกคาม การล่วงละเมิด การทอดทิ้ง และการแสวงประโยชน์',
    'สุขภาวะ สุขภาพจิต และพฤติกรรมเสี่ยง',
    'ภัยดิจิทัล เทคโนโลยี และความมั่นคงปลอดภัยสารสนเทศ',
    'ภัยจากสังคม สิ่งแวดล้อม และปัจจัยแวดล้อมภายนอก',
    'ภัยพิบัติอุบัติเหตุเหตุฉุกเฉิน และความไม่ปลอดภัยทางกายภาพ',
  ];
  const missing = TYPES6.filter((t) => !incidentFormSrc.includes(`'${t}'`));
  check(missing.length === 0, 'ตัวเลือกประเภทครบ 6 ด้านตามที่กำหนด', JSON.stringify(missing));
}
check(/class="form-group full"[\s\S]{0,120}?id="inc-type"/.test(incidentFormSrc),
  'ช่องประเภทกินเต็มความกว้างของฟอร์ม');
check(/typeMinWidth/.test(incidentFormSrc) && /measureText\(t\)/.test(incidentFormSrc),
  'ความกว้างช่องคำนวณจากตัวเลือกที่ยาวที่สุด (canvas measureText)');
check(/api\.put\('\/incident-staff'/.test(incidentStaffSrc) && /'inc-staff-' \+ u\.id/.test(incidentStaffSrc),
  'หน้าต่างกำหนดเจ้าหน้าที่บันทึกผ่าน PUT /incident-staff');
check(/router\.get\('\/incidents'/.test(opsIncidentSrc) && /router\.post\('\/incidents'/.test(opsIncidentSrc) &&
      /router\.put\('\/incidents\/:id'/.test(opsIncidentSrc) && /router\.delete\('\/incidents\/:id'/.test(opsIncidentSrc),
  'เซิร์ฟเวอร์: มี CRUD /incidents');
check(/canManageIncidents/.test(opsIncidentSrc) && /incident_staff/.test(opsIncidentSrc),
  'เซิร์ฟเวอร์: สิทธิ์ผู้ดูแล/เจ้าหน้าที่ที่ได้รับมอบหมาย');
check(/v-if="canManage"[\s\S]{0,400}?ดำเนินการ/.test(incidentsPageSrc), 'เจ้าหน้าที่ที่ได้รับมอบหมายมีปุ่ม "ดำเนินการ"');
check(/IncidentManageModal/.test(incidentsPageSrc), 'มีหน้าต่างบริหารจัดการรายการแจ้งเหตุ');
{
  const manageSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'IncidentManageModal.vue'), 'utf8');
  check(/id="inc-manage-status-reported"/.test(manageSrc) || /'inc-manage-status-' \+ s\.value/.test(manageSrc),
    'หน้าต่างบริหารจัดการมีตัวเลือกสถานะ');
  check(/api\.put\('\/incidents\/' \+ props\.record\.id, \{ status: status\.value \}\)/.test(manageSrc),
    'บันทึกสถานะผ่าน PUT /incidents/:id');
  check(/in_progress/.test(manageSrc) && /done/.test(manageSrc), 'เปลี่ยนเป็นสถานะอื่นได้ครบ');
}

/* ── ㉝ Telegram ของเมนูแจ้งเหตุ + เอาเจ้าหน้าที่สถานศึกษาออกจากรายชื่อ (ผู้ใช้สั่ง 30 พ.ย. 2569) ── */
console.log('\n㉝ แจ้งเหตุ: Telegram + รายชื่อเจ้าหน้าที่ (เฉพาะ สพป.)');

const telegramSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'telegram.js'), 'utf8');
check(/async function notifyIncidentReported/.test(telegramSrc), 'มี notifyIncidentReported (แจ้งเจ้าหน้าที่)');
check(/async function notifyIncidentStatus/.test(telegramSrc), 'มี notifyIncidentStatus (แจ้งเจ้าของเรื่อง)');
check(/telegram\.notifyIncidentReported\(newId\)/.test(opsIncidentSrc),
  'POST /incidents → แจ้งเตือนเจ้าหน้าที่ที่ถูกกำหนด');
check(/status !== prevStatus[\s\S]{0,220}?telegram\.notifyIncidentStatus/.test(opsIncidentSrc),
  'เปลี่ยนสถานะ → แจ้งเตือนเจ้าของเรื่อง (เฉพาะเมื่อเปลี่ยนจริง)');
check(/COALESCE\(user_group, 'office'\) <> 'school'/.test(opsIncidentSrc),
  'เซิร์ฟเวอร์: เจ้าหน้าที่ที่กำหนดต้องเป็นฝั่ง สพป. เท่านั้น');
check(/u\.user_group \|\| 'office'\) !== 'school'/.test(incidentStaffSrc),
  'หน้าต่างกำหนดเจ้าหน้าที่: ซ่อนรายชื่อเจ้าหน้าที่สถานศึกษา');

/* ── ㉞ ส่งหนังสือเป็นกลุ่มโรงเรียน — ต้องส่งเฉพาะโรงเรียนในกลุ่ม (ผู้ใช้แจ้ง 1 ธ.ค. 2569) ── */
console.log('\n㉞ ส่งหนังสือเป็นกลุ่มโรงเรียน');

const docsViewSrc = readFileSync(join(ROOT, 'src', 'views', 'DocumentsView.js'), 'utf8');
check((docsViewSrc.match(/var currentGroupsSelected = new Set\(\)/g) || []).length === 1,
  'เก็บกลุ่มที่เลือกไว้ที่เดียว (ไม่ประกาศซ้ำในบล็อก — กันเงาและค่าไม่ถึง save)');
check(/currentGroupsSelected\.has\(s\.group_name \|\| ''\)/.test(docsViewSrc),
  'ดึงรหัสโรงเรียนจากกลุ่มที่ติ๊กจริง');
check(!/!grpText \|\|/.test(docsViewSrc), 'ไม่มีการ fallback ไป "ทุกโรงเรียน" เมื่ออ่านชื่อกลุ่มไม่ได้แล้ว');
check(/'ส่งกลุ่มโรงเรียน: ' \+ grpNames\.join\(', '\)/.test(docsViewSrc),
  'ช่องถึงระบุ "ส่งกลุ่มโรงเรียน: …" (ไม่ชนกับ "กลุ่ม:" ของกลุ่มงาน)');
check(/if \(!grpNames\.length\) return UI\.toast\('กรุณาเลือกกลุ่มโรงเรียนก่อนกดส่ง'/.test(docsViewSrc),
  'ยังไม่เลือกกลุ่ม → เตือนก่อนส่ง');

/* ── ㉟ ผู้จัดทำที่เป็นผู้อนุมัติขั้นที่ 1 เอง → บันทึกเริ่มที่ขั้นที่ 2 (ผู้ใช้สั่ง 1 ธ.ค. 2569) ── */
console.log('\n㉟ บันทึกข้อความ: ผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1 → เริ่มที่ขั้นที่ 2');

const memoFormSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'MemoForm.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '');
check(/const isLevel1Approver = computed\(/.test(memoFormSrc) &&
      /Object\.values\(perPerson\.value\['1'\] \|\| \{\}\)\.some\(\(v\) => Number\(v\) === myId\)/.test(memoFormSrc),
  'MemoForm: ตรวจว่าผู้ใช้มีชื่อในคอลัมน์ขั้นที่ 1');
check(/const startsAtLevel2 = computed\([\s\S]{0,220}?isLevel1Approver\.value && hasLevel2\.value/.test(memoFormSrc),
  'MemoForm: ผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1 → เริ่มที่ขั้นที่ 2');
check(/const levels = startsAtLevel2\.value \? \['2'\] : \['1', '2', '3'\]/.test(memoFormSrc),
  'MemoForm: ช่อง "ส่งบันทึกข้อความถึง" แสดงตัวเลือกขั้นที่ 2 เมื่อข้ามขั้นที่ 1');
check(/id="memo-skip-level1"/.test(memoFormSrc),
  'MemoForm: แจ้งผู้ใช้ว่าบันทึกนี้เริ่มพิจารณาที่ขั้นที่ 2');

check(/async function memoBuildChain\(staffId\)/.test(tripsBackend) &&
      /chain\[i\] = \{ level: 1, ids: \[\], skipped: true \}/.test(tripsBackend),
  'เซิร์ฟเวอร์: chain ขั้นที่ 1 เป็นช่องว่าง (ข้าม) เมื่อผู้จัดทำเป็นผู้อนุมัติขั้นที่ 1');
check(/function memoStartLevel\(row\)/.test(tripsBackend) && /function memoNextLevel\(row\)/.test(tripsBackend),
  'เซิร์ฟเวอร์: มี memoStartLevel/memoNextLevel (ขั้นแรกของ chain)');
check(/const nextLevel = memoNextLevel\(row\)/.test(tripsBackend) &&
      !/const nextLevel = approvalsArr\.length \+ 1/.test(tripsBackend),
  'เซิร์ฟเวอร์: approve/reject/return ใช้ขั้นถัดไปจาก chain');
check(/if \(built\.skip\)[\s\S]{0,700}?firstApproverId = picked/.test(tripsBackend),
  'เซิร์ฟเวอร์: ผู้รับที่เลือกในช่อง "ส่งบันทึกข้อความถึง" = ผู้อนุมัติขั้นที่ 2 (next_approver_id)');
check(/start_level: memoStartLevel\(r\)/.test(tripsBackend) && /next_level: memoNextLevel\(r\)/.test(tripsBackend),
  'เซิร์ฟเวอร์: GET /memos คืน start_level + next_level');

check(/const next = computed\(\(\) => Number\(m\.value\.next_level\) \|\| \(UI\.approvalDone\(m\.value\) \+ 1\)\)/.test(memoDecideSrc),
  'MemoDecide: ใช้ next_level จากเซิร์ฟเวอร์');
check(/const next = Number\(m\.next_level\) \|\| \(UI\.approvalDone\(m\) \+ 1\)/.test(memosPageSrc),
  'MemosPage: ปุ่มอนุมัติใช้ next_level จากเซิร์ฟเวอร์');

const approvalStepsSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'ApprovalSteps.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
check(/const startLevel = \(\) => Math\.max\(1, Number\(props\.record\.start_level\) \|\| 1\)/.test(approvalStepsSrc),
  'ApprovalSteps: อ่าน start_level');
check(/skipped: i < startLevel\(\)/.test(approvalStepsSrc) &&
      /ข้าม \(ผู้จัดทำเป็นผู้อนุมัติขั้นนี้\)/.test(approvalStepsSrc),
  'ApprovalSteps: แสดงขั้นที่ถูกข้ามอย่างชัดเจน');

check(/const nextLevelOf = \(m\) =>[\s\S]{0,600}?return levels\.length \? Math\.min\(\.\.\.levels\) : 1/.test(
  readFileSync(join(ROOT, '..', 'backend', 'routes', 'ops.js'), 'utf8')),
  'การ์ดหน้าแรก (/my-pending): นับขั้นถัดไปจากขั้นแรกของ chain');

/* ── ㊱ เมนูของเจ้าหน้าที่สถานศึกษา: เฉพาะ ผอ. เท่านั้นที่เห็น ไปราชการ (สถานศึกษา)/ลา (ผู้ใช้สั่ง 2 ธ.ค. 2569) ── */
console.log('\n㊱ เมนูสถานศึกษา: เฉพาะผู้อำนวยการสถานศึกษา');

const menusSrc2 = readFileSync(join(ROOT, 'src', 'router', 'menus.js'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
check(/function isSchoolDirector\(u\)/.test(menusSrc2) && /return !pos\.startsWith\('รอง'\)/.test(menusSrc2),
  'menus.js: ตำแหน่งขึ้นต้นด้วย "รอง" ต้องไม่ถือเป็นผู้อำนวยการสถานศึกษา');
check(/if \(role === 'school_deputy'\) return false/.test(menusSrc2),
  'menus.js: role = school_deputy → ไม่เห็นเมนูของ ผอ.');
check(!/pos\.indexOf\('ผู้อำนวยการสถานศึกษา'\) !== -1\) return true/.test(menusSrc2),
  'menus.js: ไม่ใช้การเช็คแบบมีคำอยู่ข้างใน (ทำให้ "รองผู้อำนวยการ" หลุด)');
check(/SCHOOL_DIRECTOR_ALLOWED\.includes\(key\) && isSchoolDirector\(session\.user\)/.test(menusSrc2),
  'menus.js: เมนู travel-school/leave ใช้ isSchoolDirector()');
check(/const SCHOOL_ALLOWED = \['documents', 'incidents'\]/.test(menusSrc2),
  'menus.js: เจ้าหน้าที่สถานศึกษาเห็นเฉพาะ หนังสือราชการ + แจ้งเหตุ (+ pub)');

/* ── ㊲ ไฟล์แนบหนังสือราชการ: แต่ละไฟล์ไม่เกิน 20 MB (ผู้ใช้สั่ง 3 ธ.ค. 2569) ── */
console.log('\n㊲ ไฟล์แนบหนังสือราชการ 20 MB ต่อไฟล์');

const docsLibSrc = readFileSync(join(ROOT, 'src', 'lib', 'documents.js'), 'utf8');
check(/export const DOC_MAX_FILE_BYTES = 20 \* 1024 \* 1024/.test(docsLibSrc),
  'lib/documents.js: กำหนด 20 MB ต่อไฟล์');
check(/export function docFileSizeError\(file\)/.test(docsLibSrc) &&
      /สูงสุด 20 MB ต่อไฟล์/.test(docsLibSrc),
  'lib/documents.js: มีตัวตรวจขนาดไฟล์ + ข้อความแจ้ง');
const docForms = [
  ['DocumentsFormModal.vue', readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsFormModal.vue'), 'utf8')],
  ['DocumentsIncomingFormModal.vue', readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsIncomingFormModal.vue'), 'utf8')],
  ['DocumentsOutgoingFormModal.vue', readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsOutgoingFormModal.vue'), 'utf8')],
];
for (const [name, src] of docForms) {
  check(/docFileSizeError/.test(src) && /@change="pickFile\(\$event, r\.key\)"/.test(src),
    `${name}: ตรวจขนาดไฟล์ก่อนรับไฟล์ (ใช้ $event — ใน template ไม่มีตัวแปร e)`);
  check(/แต่ละไฟล์ต้องไม่เกิน 20 MB/.test(src), `${name}: แจ้งขนาดสูงสุดให้ผู้ใช้เห็น`);
}
const uploadsLibSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'uploads.js'), 'utf8');
check(/function withLimitNotice\(instance, limit\)/.test(uploadsLibSrc),
  'เซิร์ฟเวอร์: multer error แนบขนาดที่จำกัดมาด้วย (ไม่ใช่ 5 MB ตายตัว)');
const adminRouteUploadSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
check(/createDynamicUpload\('documents', \{ fileSize: 20 \* 1024 \* 1024 \}\)/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: หนังสือราชการรับไฟล์ได้ 20 MB ต่อไฟล์');

/* ── ㊳ ช่อง "เรื่อง" แนะนำเรื่องที่เคยพิมพ์ (ผู้ใช้สั่ง 3 ธ.ค. 2569) ── */
console.log('\n㊳ ช่อง "เรื่อง": แนะนำเรื่องที่เคยพิมพ์');

check(/router\.get\('\/doc-subjects'/.test(adminRouteUploadSrc) &&
      /kind === 'memo' \? 'memo' : 'documents'/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: GET /doc-subjects (memo / documents)');

const memoFormSubjectSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'MemoForm.vue'), 'utf8');
check(/list="mf-subject-list"/.test(memoFormSubjectSrc) && /<datalist id="mf-subject-list">/.test(memoFormSubjectSrc),
  'MemoForm: ช่องเรื่องผูก datalist');
check(/api\.get\('\/doc-subjects\?kind=memo'\)/.test(memoFormSubjectSrc),
  'MemoForm: โหลดเรื่องที่เคยพิมพ์จาก /doc-subjects?kind=memo');

const docsViewSubjectSrc = readFileSync(join(ROOT, 'src', 'views', 'DocumentsView.js'), 'utf8');
check(/list: 'send-subject-list'/.test(docsViewSubjectSrc) && /id: 'send-subject-list'/.test(docsViewSubjectSrc),
  'ส่งหนังสือไปสถานศึกษา: ช่องเรื่องผูก datalist');
check(/list: 'postal-subject-list'/.test(docsViewSubjectSrc) && /id: 'postal-subject-list'/.test(docsViewSubjectSrc),
  'ส่งไปรษณีย์ภายในเขต: ช่องเรื่องผูก datalist');
check((docsViewSubjectSrc.match(/api\.get\('\/doc-subjects\?kind=documents&scope=/g) || []).length === 2,
  'ทั้ง 2 ฟอร์มโหลดเรื่องที่เคยพิมพ์ตามขอบเขต (office/school)');

/* ฟอร์มลงทะเบียนรับหนังสือ — เพิ่มตามผู้ใช้สั่ง 4 ธ.ค. 2569 */
const incomingFormSubjectSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsIncomingFormModal.vue'), 'utf8');
check(/list="if-subject-list"/.test(incomingFormSubjectSrc) &&
      /<datalist id="if-subject-list">/.test(incomingFormSubjectSrc) &&
      /v-for="s in subjectOptions"/.test(incomingFormSubjectSrc),
  'ลงทะเบียนรับหนังสือ: ช่องเรื่องผูก datalist');
check(/api\.get\('\/doc-subjects\?kind=documents&scope=all'\)/.test(incomingFormSubjectSrc),
  'ลงทะเบียนรับหนังสือ: โหลดเรื่องที่เคยลงทะเบียนจาก /doc-subjects?scope=all');
const outgoingFormSubjectSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsOutgoingFormModal.vue'), 'utf8');
check(/list="of-subject-list"/.test(outgoingFormSubjectSrc) &&
      /<datalist id="of-subject-list">/.test(outgoingFormSubjectSrc) &&
      /v-for="s in subjectOptions"/.test(outgoingFormSubjectSrc),
  'ลงทะเบียนเลขหนังสือส่ง: ช่องเรื่องผูก datalist');
check(/api\.get\('\/doc-subjects\?kind=documents&scope=' \+ \(isSchoolUser\.value \? 'school' : 'office'\)\)/.test(outgoingFormSubjectSrc),
  'ลงทะเบียนเลขหนังสือส่ง: โหลดเรื่องตามขอบเขต (office/school)');
check(/scope === 'all'/.test(adminRouteUploadSrc) &&
      /scope === 'school' \? 'school' : req\.query\.scope === 'all' \? 'all' : 'office'/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: รองรับ scope=all (เรื่องของหนังสือทั้งหมด)');

/* ── ㊶ ใบส่งต่อภายใน (ส่งไปรณีย์ภายในเขต) ต้องไม่แสดงในหนังสือรับของคนอื่น (ผู้ใช้สั่ง 3 ธ.ค. 2569) ── */
console.log('\n㊶ ใบส่งต่อภายในไม่แสดงในหนังสือรับ');

check(/fd\.append\('is_dispatch', '1'\)/.test(docsViewSubjectSrc),
  'หน้าส่งไปรณีย์ภายในเขตตั้งธง is_dispatch = 1');
const adminRouteDispatchSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
check(/const isDispatchVal = Number\(b\.is_dispatch\) \? 1 : 0/.test(adminRouteDispatchSrc) &&
      /secretHash, isDispatchVal\)/.test(adminRouteDispatchSrc),
  'เซิร์ฟเวอร์: POST /documents บันทึก is_dispatch');
check(/AND COALESCE\(d\.is_dispatch, 0\) = 0/.test(adminRouteDispatchSrc),
  'เซิร์ฟเวอร์: หนังสือรับของทุกกลุ่มงานไม่รวมใบส่งต่อภายใน');
const dbDispatchSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
check(/\['documents', 'is_dispatch', 'is_dispatch INT DEFAULT 0'\]/.test(dbDispatchSrc),
  'ฐานข้อมูล: มีคอลัมน์ is_dispatch');
check(/async function backfillDispatchFlag\(\)/.test(dbDispatchSrc),
  'ฐานข้อมูล: ตั้งธงให้หนังสือเก่าที่เป็นใบส่งต่อภายใน');

/* ── ㊴ แท็บหนังสือรับมีคอลัมน์ "เลขหนังสือรับ" จากทะเบียนหนังสือรับ (ผู้ใช้สั่ง 3 ธ.ค. 2569) ── */
console.log('\n㊴ หนังสือรับ: คอลัมน์เลขหนังสือรับ');

const docsPageColSrc = readFileSync(join(ROOT, 'src', 'pages', 'DocumentsPage.vue'), 'utf8');
check(/if \(t === 'incoming'\) \{\s*\n\s*cols\.push\(\{\s*\n\s*key: 'reg_no',\s*\n\s*label: 'เลขหนังสือรับ'/.test(docsPageColSrc),
  'DocumentsPage: แท็บหนังสือรับมีคอลัมน์ "เลขหนังสือรับ" (key reg_no)');
check(/r\.reg_no[\s\S]{0,120}?text: r\.reg_no/.test(docsPageColSrc),
  'แสดงเลขจริงเมื่อลงทะเบียนแล้ว และ "-" เมื่อยังไม่ลงทะเบียน');
const exportColsSrc = readFileSync(join(ROOT, 'src', 'lib', 'documents.js'), 'utf8');
check(/incoming: \[\s*\['is_read', 'สถานะ'\], \['doc_no', 'เลขที่หนังสือ'\], \['reg_no', 'เลขหนังสือรับ'\]/.test(exportColsSrc),
  'ไฟล์ Excel ของแท็บหนังสือรับมีคอลัมน์เลขหนังสือรับด้วย');

/* ── ㊵ หนังสือราชการ: แบ่งหน้าอย่างหน้าคำขอไปราชการ (10 เลขหน้า) (ผู้ใช้สั่ง 3 ธ.ค. 2569) ── */
console.log('\n㊵ หนังสือราชการ: แบ่งหน้าแบบหน้าคำขอไปราชการ');

check(/<Pagination\s[\s\S]{0,220}?:max-numbers="10"/.test(docsPageColSrc),
  'DocumentsPage: ใช้ <Pagination> และแสดงเลขหน้า 10 หน้า');
check(/:total="docs\.length"/.test(docsPageColSrc) && /:page="currentPage"/.test(docsPageColSrc),
  'DocumentsPage: ผูกจำนวนรายการ/หน้าปัจจุบันกับ Pagination');
check(/const orderedDocs = computed\(\(\) => docs\.value\.slice\(\)\.reverse\(\)\)/.test(docsPageColSrc),
  'DocumentsPage: เรียง เก่า → ใหม่ (หน้า 1 = รายการแรก)');
check(/\.slice\(\(currentPage\.value - 1\) \* PAGE_SIZE, currentPage\.value \* PAGE_SIZE\)\s*\.reverse\(\)/.test(docsPageColSrc),
  'DocumentsPage: ในแต่ละหน้าแสดงใหม่ → เก่า (บนสุด = ใหม่สุดของหน้านั้น)');
check(/currentPage\.value = totalPages\.value;/.test(docsPageColSrc) &&
      !/doc_page_/.test(docsPageColSrc.replace(/^\s*\*.*$/gm, '')),
  'DocumentsPage: ทุกแท็บเริ่มที่หน้าสุดท้ายเสมอ (ไม่จำหน้าค้างใน localStorage)');

/* ── ㊺ ตัวกรอง "สังกัด/กลุ่มงาน" เริ่มที่ "ทุกกลุ่มงาน" เสมอ (ผู้ใช้สั่ง 4 ธ.ค. 2569) ── */
console.log('\n㊺ ตัวกรองสังกัด/กลุ่มงาน: เริ่มที่ "ทุกกลุ่มงาน" ทุกครั้ง');
check(/<option value="">ทุกกลุ่มงาน<\/option>/.test(docsPageColSrc),
  'ตัวเลือกแรกของตัวกรองคือ "ทุกกลุ่มงาน"');
check(/watch\(currentType, \(\) => \{\s*\n\s*if \(workgroup\.value\) \{[\s\S]{0,180}?workgroup\.value = '';/.test(docsPageColSrc),
  'เปลี่ยนแท็บ → ล้างค่ากลุ่มงานกลับเป็น "ทุกกลุ่มงาน"');
check(/function looksLikeSchool\(v\)/.test(docsPageColSrc) &&
      /if \(String\(d\.creator_group \|\| 'office'\) === 'school'\) continue;/.test(docsPageColSrc),
  'ตัวกรองกลุ่มงาน: ไม่เอา "โรงเรียน" มาเป็นตัวเลือก (ข้ามหนังสือของฝั่งสถานศึกษา)');

/* ── ㊻ กดปุ่ม "ลงทะเบียน" = อ่านแล้ว (ผู้ใช้สั่ง 4 ธ.ค. 2569) ── */
console.log('\n㊻ กดปุ่มลงทะเบียน → สถานะอ่านแล้ว');

check(/function markRowRead\(row\)/.test(docsPageColSrc) &&
      /api\s*\n?\s*\.put\('\/document-recipients\/' \+ row\.id \+ '\/read'\)/.test(docsPageColSrc),
  'DocumentsPage: markRowRead() เรียก PUT /document-recipients/:id/read');
check(/function openIncomingRegister\(row\) \{[\s\S]{0,600}?markRowRead\(row\);/.test(docsPageColSrc),
  'DocumentsPage: กดปุ่ม "ลงทะเบียน" → ทำเครื่องหมายอ่านแล้วทันที');
check(/if \(v === 1\) \{?[\s\S]{0,80}?onDetailRead\(row\.id\);/.test(docsPageColSrc),
  'DocumentsPage: อัปเดตแถวทันทีหลังเซิร์ฟเวอร์ยืนยัน (ไม่ต้องรีเฟรช)');

/* ── ㊼ คอลัมน์ "ถึง": ย่อเมื่อเกิน 3 รายการ + คลิกดูทั้งหมด (ผู้ใช้สั่ง 4 ธ.ค. 2569) ── */
console.log('\n㊼ คอลัมน์ "ถึง": ย่อ/ขยายรายการ');

check(/kind: 'toOrg'/.test(docsPageColSrc) && /<ToOrgCell :text="r\.to_org \|\| ''" \/>/.test(docsPageColSrc),
  'DocumentsPage: คอลัมน์ "ถึง" ใช้ ToOrgCell');
const toOrgSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'ToOrgCell.vue'), 'utf8');
check(/const COLLAPSED = 3;/.test(toOrgSrc), 'ToOrgCell: แสดง 3 รายการเมื่อย่อ');
check(/items\.value\.length > COLLAPSED/.test(toOrgSrc) && /items\.value\.slice\(0, COLLAPSED\)/.test(toOrgSrc),
  'ToOrgCell: เกิน 3 รายการ → ย่อ + "…"');
check(/@click="toggle"/.test(toOrgSrc) && /ย่อกลับ/.test(toOrgSrc),
  'ToOrgCell: คลิกเพื่อดูทั้งหมด / ย่อกลับ');

const paginationSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'Pagination.vue'), 'utf8');
check(/maxNumbers: \{ type: Number, default: 7 \}/.test(paginationSrc),
  'Pagination: มี prop maxNumbers (ค่าเริ่มต้น 7 — หน้าอื่นไม่เปลี่ยน)');
check(/const middle = max - 2;/.test(paginationSrc) && /out\.push\(n\);/.test(paginationSrc),
  'Pagination: แสดงหน้าแรก/หน้าสุดท้ายเสมอ + หน้าตรงกลางไม่เกิน maxNumbers');

/* ── ㊷ คอลัมน์ไฟล์: ไอค่อนเอกสาร + หน้าต่างดูไฟล์แนบทั้งหมด (ผู้ใช้สั่ง 3 ธ.ค. 2569) ── */
console.log('\n㊷ คอลัมน์ไฟล์: ไอค่อน + ดูไฟล์แนบทั้งหมด');

check(/class="btn btn-xs btn-outline file-icon-btn"/.test(docsPageColSrc) &&
      /@click="openFiles\(r\)"/.test(docsPageColSrc),
  'DocumentsPage: คอลัมน์ไฟล์เป็นไอค่อน กดแล้วเปิดหน้าต่างไฟล์แนบ');
check(/const filesDoc = ref\(null\)/.test(docsPageColSrc) &&
      /<DocumentsFilesModal v-if="filesDoc"/.test(docsPageColSrc),
  'DocumentsPage: เปิด DocumentsFilesModal ตามรายการที่เลือก');
const filesModalSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsFilesModal.vue'), 'utf8');
check(/const files = computed\(\(\) => parseFiles\(props\.doc && props\.doc\.file\)\)/.test(filesModalSrc),
  'DocumentsFilesModal: แสดงไฟล์แนบทุกไฟล์ของเอกสาร (ไม่ใช่ไฟล์เดียว)');

/* ── ㊸ ปั้มรับ: ฝังเฉพาะรูปที่ปั้ม ไม่ rasterize หน้า (ผู้ใช้สั่ง 3 ธ.ค. 2569) ── */
console.log('\n㊸ ปั้มรับ: ไม่ rasterize หน้า + เขียนทับไฟล์เดิม');

const stampEditorSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsStampEditor.vue'), 'utf8');
check(/const stampPng = await pdfDoc\.embedPng\(stampBytes\)/.test(stampEditorSrc),
  'ตัวปั้ม: ฝังเฉพาะรูปปั้มลง PDF เดิม (ไม่วาดหน้าทั้งหน้าเป็นภาพ)');
check(/function pdfStampRect\(/.test(stampEditorSrc) &&
      /normRotation\(page\.getRotation\(\)\.angle\)/.test(stampEditorSrc) &&
      /rotate: PDFLib\.degrees\(rect\.angle\)/.test(stampEditorSrc),
  'ตัวปั้ม: คิด /Rotate ของหน้า PDF (ปั้มรับไม่ถูกหมุนตามหน้า)');
check(!/pg\.drawImage\(imgEmbed, \{ x: 0, y: 0, width: dims\.width, height: dims\.height \}\)/.test(stampEditorSrc),
  'ตัวปั้ม: ไม่มีการแทนหน้าเต็มหน้าด้วยภาพอีก');
check(/cv\.width = im\.naturalWidth/.test(stampEditorSrc) && /cv\.height = im\.naturalHeight/.test(stampEditorSrc),
  'ตัวปั้ม (รูปภาพ): วาดที่ความละเอียดต้นฉบับ');
check(/const mime = orig === 'image\/jpeg' \? 'image\/jpeg' : orig === 'image\/webp' \? 'image\/webp' : 'image\/png'/.test(stampEditorSrc),
  'ตัวปั้ม (รูปภาพ): คงรูปแบบไฟล์เดิม');
check(/emit\('stamped', new File\(\[outBytes\], props\.file\.name/.test(stampEditorSrc),
  'ตัวปั้ม: ใช้ชื่อไฟล์เดิม (ให้เซิร์ฟเวอร์เขียนทับ)');
check(/defaultText: \{ type: String, default: '' \}/.test(stampEditorSrc) &&
      /const textVal = ref\(String\(props\.defaultText \|\| ''\)\)/.test(stampEditorSrc) &&
      /t === 'text' && !String\(textVal\.value \|\| ''\)\.trim\(\) && props\.defaultText/.test(stampEditorSrc),
  'ตัวปั้ม: เครื่องมือ Text ดึงเลขหนังสือรับมาใช้ (defaultText)');

const adminStampSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
check(/fs\.copyFileSync\(srcAbs, dstAbs\); \/\/ เขียนทับเนื้อหาไฟล์เดิม/.test(adminStampSrc),
  'เซิร์ฟเวอร์: เขียนทับไฟล์เดิมในที่เดิม (stamp_replace)');
check(/const fileToDelete = null/.test(adminStampSrc) || /let fileToDelete = null/.test(adminStampSrc),
  'เซิร์ฟเวอร์: ไม่ลบไฟล์เดิมทิ้งหลังปั้ม');

/* ปั๊มทับ "ไฟล์ที่แนบใหม่" ต้องแทนที่ในแถวเดิม ไม่ใช่ต่อท้าย (ผู้ใช้แจ้ง 3 ธ.ค. 2569) */
const incStampSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsIncomingFormModal.vue'), 'utf8');
check(/const stampRowKey = ref\(null\)/.test(incStampSrc) && /stampRowKey\.value = row\.key/.test(incStampSrc),
  'ฟอร์มลงทะเบียนรับ: จำแถวของไฟล์ที่กำลังปั้ม');
check(/if \(stampRowKey\.value != null\)[\s\S]{0,260}?row\.file = f;/.test(incStampSrc),
  'ฟอร์มลงทะเบียนรับ: ปั้มทับไฟล์ที่แนบใหม่ → แทนที่ไฟล์ในแถวเดิม (ไม่มีไฟล์เกินมา 1)');
check(/:default-text="regNo"/.test(incStampSrc),
  'ฟอร์มลงทะเบียนรับ: ส่งเลขหนังสือรับให้ตัวปั้ม (เครื่องมือ Text ใช้ได้ทันที)');

/* ใบส่งต่อภายในต้องมีเลขรับของต้นฉบับ (ผู้ใช้แจ้ง 3 ธ.ค. 2569) */
check(/doc_no: docNo\.value,\s*\n\s*reg_no: regNo\.value/.test(incStampSrc),
  'ฟอร์มลงทะเบียนรับ: ส่งเลขที่หนังสือ/เลขรับของต้นฉบับไปกับ prefill');
check(/fd\.append\('reg_no', preRegNo\)/.test(docsViewSubjectSrc) && /const preRegNo = String\(\(prefill && prefill\.reg_no\) \|\| ''\)/.test(docsViewSubjectSrc),
  'หน้าส่งไปรณีย์: บันทึกเลขรับของต้นฉบับลงใบส่งต่อ');
const dbDispatchSrc2 = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
check(/async function backfillDispatchNumbers\(\)/.test(dbDispatchSrc2),
  'ฐานข้อมูล: เติมเลขรับให้ใบส่งต่อเก่าที่ว่าง (จับคู่เรื่องเดียวกัน ±3 วัน)');

/* ── ㊹ หนังสือรับของเจ้าหน้าที่ สพป. แยก 2 แท็บ (ผู้ใช้สั่ง 3 ธ.ค. 2569) ── */
console.log('\n㊹ หนังสือรับ: แยกแท็บ จากสถานศึกษา / ภายในเขต');

check(/const incomingSource = ref\('school'\)/.test(docsPageColSrc) &&
      /const INCOMING_SOURCES = \[/.test(docsPageColSrc),
  'DocumentsPage: มีแท็บย่อย 2 แท็บ (จากสถานศึกษา / ภายในเขต)');
check(/const outgoingSource = ref\('school'\)/.test(docsPageColSrc) &&
      /const OUTGOING_SOURCES = \[/.test(docsPageColSrc) &&
      /id="doc-outgoing-source"/.test(docsPageColSrc),
  'DocumentsPage: หนังสือส่งมีแท็บย่อย 2 แท็บ (ไปสถานศึกษา / ภายในเขต)');
check(/const activeSource = computed\(\(\) => \{/.test(docsPageColSrc) &&
      /qs\.push\('source=' \+ encodeURIComponent\(activeSource\.value\)\)/.test(docsPageColSrc),
  'DocumentsPage: ส่ง source ของแท็บปัจจุบัน (รับ/ส่ง) ไปกรอง');
check(/d\.to_org REGEXP '\^\[0-9\]\{7,8\}'/.test(adminRouteUploadSrc) &&
      /document_school_targets t2/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: แยกหนังสือส่ง "ไปสถานศึกษา" ด้วย targets/to_org');
check(/id="doc-incoming-source"/.test(docsPageColSrc) &&
      /v-if="showIncomingSource"/.test(docsPageColSrc),
  'DocumentsPage: แสดงแท็บย่อยเฉพาะแท็บหนังสือรับของเจ้าหน้าที่ สพป.');
check(/qs\.push\('source=' \+ encodeURIComponent\(activeSource\.value\)\)/.test(docsPageColSrc),
  'DocumentsPage: ส่ง source ไปกรองที่เซิร์ฟเวอร์');
check(/:extra-query="activeSource \? \['source=' \+ activeSource\] : \[\]"/.test(docsPageColSrc),
  'DocumentsPage: ไฟล์ Excel ใช้ตัวกรองเดียวกับที่เห็นบนจอ');
check(/src === 'school' \|\| src === 'office'/.test(adminRouteUploadSrc) &&
      /d\.sender_type IN \('school', 'school_to_school'\)/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: กรอง source=school / source=office ตามผู้ส่ง');
check(/WHEN d\.sender_type = 'office' AND d\.created_by = \? THEN 1/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: หนังสือภายในเขตที่ฉันเป็นคนส่ง → อ่านแล้วอัตโนมัติ');
check(/AND NOT \$\{isSchoolLetter\} AND \(COALESCE\(d\.is_dispatch, 0\) = 1 OR dr\.id IS NOT NULL\)/.test(adminRouteUploadSrc) &&
      /src === 'school'[\s\S]{0,200}?isSchoolLetter/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: แท็บหนังสือรับภายในเขต = ใบไปรณีย์ + หนังสือที่ส่งถึงฉันโดยตรง');
check(!/\(d\.sender_type = 'school' AND COALESCE\(d\.is_registered, 0\) = 1\)/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: ไม่เอาหนังสือในทะเบียนหนังสือรับมาแสดงในแท็บภายในเขต');

/* ── [53] ทะเบียนหนังสือรับ: ทุกคนใน สพป. เห็น แต่แก้/ลบเฉพาะสารบัญเขต (ผู้ใช้สั่ง 4 ธ.ค. 2569) ── */
console.log('\n[53] ทะเบียนหนังสือรับ: เปิดให้ทุกคนเห็นแบบอ่านอย่างเดียว');

const docsPageRegSrc = readFileSync(join(ROOT, 'src', 'pages', 'DocumentsPage.vue'), 'utf8');
check(/if \(!isSchoolUser\.value\) out\.push\(TYPES\[2\]\)/.test(docsPageRegSrc),
  'DocumentsPage: เจ้าหน้าที่ สพป. ทุกคนเห็นแท็บ "ทะเบียนหนังสือรับ"');
check(/\{ label: '▭ ลงทะเบียนหนังสือรับ', bg: '#0f766e', show: isAdmin\.value \|\| isOfficeDocStaff\.value/.test(docsPageRegSrc),
  'ปุ่ม "ลงทะเบียนหนังสือรับ" แสดงเฉพาะ admin/เจ้าหน้าที่สารบัญเขต');
check(/currentType\.value === 'incoming_reg' && !isAdmin\.value && !isOfficeDocStaff\.value && !isSchoolUser\.value\) return false;/.test(docsPageRegSrc),
  'DocumentsPage: แถวในทะเบียนหนังสือรับแก้/ลบไม่ได้สำหรับเจ้าหน้าที่ทั่วไป');
check(/v-if="currentType === 'incoming_reg' && \(isAdmin \|\| isOfficeDocStaff\)"/.test(docsPageRegSrc) &&
      (docsPageRegSrc.match(/v-if="currentType === 'incoming_reg' && \(isAdmin \|\| isOfficeDocStaff\)"/g) || []).length === 2,
  'ปุ่ม "นำออกจากทะเบียน" และ "ส่งไปรษณีย์" แสดงเฉพาะ admin/เจ้าหน้าที่สารบัญเขต');
check(/const isIncomingRegistryRow =[\s\S]{0,1800}?!isIncomingRegistryRow && Number\(row\.created_by\) === uid/.test(adminRouteUploadSrc) &&
      /row\.can_edit = !row\.locked && \(\s*isAdmin \|\| officeClerk/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: can_edit ของแถวทะเบียนหนังสือรับ = admin/สารบัญเขตเท่านั้น');
check(/เฉพาะเจ้าหน้าที่สารบัญเขตเท่านั้นที่แก้ไขหนังสือในทะเบียนหนังสือรับได้/.test(adminRouteUploadSrc) &&
      /เฉพาะเจ้าหน้าที่สารบัญเขตเท่านั้นที่ลบหนังสือในทะเบียนหนังสือรับได้/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: PUT/DELETE ของทะเบียนหนังสือรับ จำกัดสิทธิ์');
check(/sql \+= " AND \(COALESCE\(u\.user_group, 'office'\) != 'school' OR d\.sender_type = 'school'\)"/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: ทะเบียนหนังสือรับเห็นรายการเดียวกับที่สารบัญเขตเห็น');
check(/OR \(d\.sender_type = 'office' AND COALESCE\(d\.is_dispatch, 0\) = 1 AND d\.created_by = \?\)/.test(adminRouteUploadSrc) === false &&
      /WHERE \(dr\.id IS NOT NULL\s*\n\s*\$\{officeShared\}\)/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: ผู้ส่งไม่เห็นใบที่ตัวเองส่งต่อในกล่องรับ (เห็นเฉพาะผู้รับ)');
const exportExtraSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsExportModal.vue'), 'utf8');
check(/extraQuery: \{ type: Array, default: \(\) => \[\] \}/.test(exportExtraSrc) &&
      /for \(const x of \(props\.extraQuery \|\| \[\]\)\)/.test(exportExtraSrc),
  'หน้าดาวน์โหลด Excel: รับตัวกรองเพิ่มเติม (source)');
check(/\/uploads\/' \+ UI\.encodePath\(p\)/.test(filesModalSrc),
  'DocumentsFilesModal: ลิงก์ไฟล์ใช้ UI.encodePath (ไม่พังเมื่อมีอักขระพิเศษ)');
const docLibNameSrc = readFileSync(join(ROOT, 'src', 'lib', 'documents.js'), 'utf8');
check(/export function fileDisplayName\(name, path\)/.test(docLibNameSrc) &&
      /const broken = \/\\\?\/\.test\(custom\) && !\/\[A-Za-zก-๙\]\/\.test\(custom\);/.test(docLibNameSrc),
  'lib/documents: fileDisplayName() แทนชื่อไฟล์ที่เสีย (มีแต่ ?/ตัวเลข) ด้วยชื่อไฟล์จริง');
check(/fileDisplayName\(names\.value\[i\], p\)/.test(filesModalSrc),
  'DocumentsFilesModal: ใช้ fileDisplayName() กับชื่อไฟล์');
const detailModalNameSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsDetailModal.vue'), 'utf8');
check(/const fileLabel = \(p, i\) => fileDisplayName\(fileNames\.value\[i\], p\)/.test(detailModalNameSrc),
  'DocumentsDetailModal: ใช้ fileDisplayName() กับชื่อไฟล์');
const incomingFormNameSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsIncomingFormModal.vue'), 'utf8');
check(/const broken = \/\\\?\/\.test\(raw\) && !\/\[A-Za-zก-๙\]\/\.test\(raw\);/.test(incomingFormNameSrc) &&
      /name: broken \? '' : raw/.test(incomingFormNameSrc),
  'ฟอร์มลงทะเบียนรับหนังสือ: ชื่อไฟล์เก่าที่เสีย → เริ่มช่องว่างให้ตั้งใหม่');

/* ── ㉒ ผู้อนุมัติขั้นต้น (สายสถานศึกษา) เลือกผู้อนุมัติ (ผู้ใช้สั่ง 26 พ.ย. 2569) ──
 *
 * ขั้นที่ 2 (อนุมัติขั้นต้น) → เลือกผู้อนุมัติ (ขั้นที่ 3) จากคอลัมน์ "ผู้อนุมัติ"
 * คนที่เลือกเป็นผู้อนุมัติขั้นสุดท้ายของคำขอใบนั้น
 */
console.log('\n㉒ ผู้อนุมัติขั้นต้น (สถานศึกษา) เลือกผู้อนุมัติ');

check(/showFinalApprover = computed\(\(\) => props\.mode === 'level1'\)/.test(decideSrc),
  'หน้าต่างอนุมัติขั้นต้น: มีตัวเลือกผู้อนุมัติทั้ง 2 สาย');
check(/travelFinalApproverCandidates/.test(approvalsSrc), 'approvals: มีรายชื่อผู้อนุมัติให้เลือก');
check(!/การเลือกผู้อนุมัติใช้กับสายเจ้าหน้าที่ สพป/.test(tripsBackend),
  'เซิร์ฟเวอร์: ไม่ปฏิเสธการเลือกผู้อนุมัติของสายสถานศึกษาแล้ว');
check(/const curLevel = Number\(currentLevels\[doneCount\]\) \|\| 0/.test(tripsBackend),
  'เซิร์ฟเวอร์: ตรวจว่าขั้นปัจจุบันไม่ใช่ขั้นผู้อนุมัติก่อนบันทึก');
check(/canTravelApprover\(user, curLevel, id\)/.test(tripsBackend),
  'เซิร์ฟเวอร์: คนที่ตั้งค่าต้องมีสิทธิ์ในขั้นนั้นจริง');
check(/if \(Number\(r\.final_approver_id\) && next === finalLv\)/.test(travelPageSrc),
  'TravelPage: ปุ่มอนุมัติขั้นสุดท้ายเป็นของคนที่ถูกเลือก (ทั้ง 2 สาย)');

/* ผู้ใช้สั่ง 26 พ.ย. 2569: ตำแหน่งมาก่อนผู้อนุมัติ + เปลี่ยนชื่อส่วนในขั้นอนุมัติขั้นต้น */
{
  const posIdx = decideSrc.indexOf('id="travel-position-label"');
  const apprIdx = decideSrc.indexOf('id="travel-final-approver"');
  check(posIdx > -1 && apprIdx > -1 && posIdx < apprIdx,
    'หน้าต่างอนุมัติขั้นต้น: "เลือกตำแหน่ง" อยู่ก่อน "เลือกผู้อนุมัติ"',
    `ตำแหน่ง: position=${posIdx} approver=${apprIdx}`);
}
check(/mode === 'level1' \? 'เลือกตำแหน่งของท่าน\/อนุมัติขั้นต้น' : 'กรุณาเลือกตำแหน่งที่จะอนุมัติ\/อนุญาต'/.test(decideSrc),
  'หัวข้อ "เลือกตำแหน่งของท่าน/อนุมัติขั้นต้น" ในขั้นอนุมัติขั้นต้น (ขั้นสุดท้ายยังใช้ข้อความเดิม)');

/* ── ⑤ ช่องที่ checkbox เป็นตัวคุม ต้องผูก disabled กับ "ติ๊กไว้" ไม่ใช่ "ค่าในช่อง" ──
 *
 * บั๊กที่เจอจริงใน TravelForm.vue (ยื่นคำขอไปราชการ)
 *   :disabled="f.expense_items[it.key] <= 0"
 *   ค่าเริ่มต้นของช่องคือ 0 → 0 <= 0 → disabled ถาวร
 *   และ @change ของ checkbox ล้างค่าเฉพาะตอน "เอาติ๊กออก" ไม่เคยเปิดช่องให้
 *   → ตัวตายวน: พิมพ์ไม่ได้เพราะค่าเป็น 0 · ค่าจะบวกได้ก็ต่อเมื่อพิมพ์ · ติ๊กก็ไม่ช่วย
 *   → ผู้ใช้กรอกค่าเบี้ยเลี้ยง/ค่าเช่าที่พัก/ค่าพาหนะ/ค่าใช้จ่ายอื่น ไม่ได้เลย
 *
 * โค้ดเดิม (docs/legacy/source-v1/js/views/travel.js) ทำถูกแล้ว:
 *   checkbox onchange → input.disabled = !checkbox.checked
 *   ค่าเริ่มต้น disabled = true แล้วติ๊กแล้วถึงพิมพ์ได้
 */
console.log('\n⑤ ช่องที่ checkbox เป็นตัวคุม ต้องผูก disabled กับการติ๊ก ไม่ใช่ค่าในช่อง');

const travel = readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelForm.vue'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');

check(!/:disabled="f\.expense_items\[it\.key\]\s*<=\s*0"/.test(travel),
  'TravelForm: ไม่ผูก disabled กับค่าในช่อง (ช่องจะถูกล็อกถาวร กรอกไม่ได้)',
  'ถ้าผูกกับค่า: ค่าเริ่มต้น 0 → disabled → พิมพ์ไม่ได้ → ค่าก็ไม่มีทางเป็นบวก');
check(/:disabled="!expenseChecked\[it\.key\]"/.test(travel),
  'TravelForm: disabled ผูกกับสถานะการติ๊ก (expenseChecked)');
check(/expenseChecked\.value\[key\]\s*=\s*!!on/.test(travel),
  'TravelForm: มี toggleExpense() จำสถานะการติ๊ก');
check(/function toggleExpense\(key, on\)[\s\S]{0,220}?if \(!on\)[\s\S]{0,80}?expense_items\[key\]\s*=\s*(0|'')/.test(travel),
  'TravelForm: เอาติ๊กออกแล้วล้างค่าในช่อง (ไม่ใช่ค้างยอดเก่าไว้แล้วส่งต่อไป)');
check(/expenseChecked\.value\.baht\s*\?/.test(travel),
  'TravelForm: ตอนส่งข้อมูลเช็ค "ติ๊กไว้" ไม่ใช่ "ค่ามากกว่า 0"',
  'ถ้าเช็คแค่ค่า: ติ๊กแล้วลืมพิมพ์จำนวน → ยอด 0 ถูกส่งไปเหมือนไม่ได้ติ๊ก');

/* ── ㊽ เวลาใต้ช่อง "วันที่" ของหนังสือรับ/ส่ง (ผู้ใช้สั่ง 4 ธ.ค. 2569) ── */
console.log('\n㊽ หนังสือรับ/ส่ง: แสดงเวลาเป็นบรรทัดเล็กจาง ๆ ใต้ช่องวันที่');

check(/function docTimeOf\(r\)/.test(docsPageColSrc) &&
      /return `\$\{String\(m\[1\]\)\.padStart\(2, '0'\)\}:\$\{m\[2\]\}`/.test(docsPageColSrc),
  'DocumentsPage: docTimeOf() ดึงเวลา HH:MM จาก created_at');
check(/const withTime = t === 'incoming' \|\| t === 'outgoing'/.test(docsPageColSrc) &&
      /sub: withTime \? docTimeOf\(r\) : ''/.test(docsPageColSrc),
  'DocumentsPage: คอลัมน์วันที่ของหนังสือรับ/ส่งมีค่า sub (เวลา)');
check(/<span v-if="c\.cell && c\.cell\(r\)\.sub" class="cell-sub">/.test(docsPageColSrc),
  'DocumentsPage: template แสดงบรรทัดย่อยใต้ข้อความ (เฉพาะเมื่อมีค่า sub)');
check(/\.cell-sub \{[\s\S]{0,200}?font-size: 11px;[\s\S]{0,120}?color: #94a3b8;/.test(docsPageColSrc),
  'DocumentsPage: .cell-sub ตัวเล็กกว่าและสีจางกว่าวันที่');
check(/<template v-if="!c\.cell && !c\.kind">\{\{ r\[c\.key\] \}\}<\/template>/.test(docsPageColSrc),
  'DocumentsPage: คอลัมน์ที่ไม่มี cell()/kind (เรื่อง · จาก · เลขที่) ยังแสดงค่าของแถว',
  'เคยพลาด: เพิ่มบรรทัดเวลาแล้วลบ fallback ทิ้ง → คอลัมน์ "เรื่อง" กับ "จาก" ว่างทั้งตาราง');
check(!/key: 'status',\s*\n\s*label: 'สถานะ'/.test(docsPageColSrc) &&
      /หนังสือส่งไปสถานศึกษา, หนังสือส่งภายในเขต/.test(docsPageColSrc),
  'DocumentsPage: หนังสือส่ง (ทั้งฝั่ง สพป. และสถานศึกษา) ไม่มีคอลัมน์ "สถานะ" แล้ว',
  'ผู้ใช้สั่ง 4 ธ.ค. 2569: เอาคอลัมน์สถานะออกจากรายการหนังสือส่งทุกแท็บ');

/* ── ㊾ โรงเรียนส่งหนังสือถึงกลุ่มงานใน สพป. (ผู้ใช้สั่ง 4 ธ.ค. 2569) ── */
console.log('\n㊾ ส่งหนังสือไป สพป.: เลือก "สังกัด/กลุ่มงาน" ได้ (ไม่ผ่านสารบัญเขต)');

const docsViewSendSrc = readFileSync(join(ROOT, 'src', 'views', 'DocumentsView.js'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(/id: 'send-to'/.test(docsViewSendSrc) &&
      /สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2 \(ส่งถึงเจ้าหน้าที่สารบัญเขต\)/.test(docsViewSendSrc),
  'ฟอร์มส่งหนังสือของสถานศึกษา: "ส่งถึง" เป็นตัวเลือก ค่าเริ่มต้น = ถึงเจ้าหน้าที่สารบัญเขต');
check(/api\.get\('\/workplace-groups'\)/.test(docsViewSendSrc) &&
      /officeGroups\.forEach\(function \(g\) \{ toSel\.append\(/.test(docsViewSendSrc),
  'ฟอร์มส่งหนังสือของสถานศึกษา: เติมตัวเลือกกลุ่มงานจาก /workplace-groups');
check(/toPick !== 'office'[\s\S]{0,120}?'กลุ่ม:' \+ toPick/.test(docsViewSendSrc),
  'ฟอร์มส่งหนังสือของสถานศึกษา: เลือกกลุ่มงาน → ส่ง to_org = "กลุ่ม:<ชื่อกลุ่ม>"');
check(/var toOfficeGroup = senderTypeVal === 'school' && _toOrgVal\.startsWith\('กลุ่ม:'\)/.test(adminRouteUploadSrc) &&
      !/autoRegNo = await nextDocNo/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: โรงเรียนส่งถึงกลุ่มงาน/สารบัญเขต → ไม่รันเลขหนังสือรับอัตโนมัติ (รอลงทะเบียนรับ)');
check(/if \(toOfficeGroup\) \{[\s\S]{0,500}?workplace IN \(\$\{ph\}\)[\s\S]{0,120}?insertRecip\.run\(docId, s\.id\)/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: ส่งถึงกลุ่มงาน → ผู้รับ = บุคลากรในกลุ่มงานนั้น');

/* ── ㊿ หมายเหตุการเข้างานตั้งแต่ 08:31 + คอลัมน์หมายเหตุ (ผู้ใช้สั่ง 4 ธ.ค. 2569) ── */
console.log('\n㊿ ลงเวลาเข้างานหลัง 08:30: ถามหมายเหตุ + แสดงคอลัมน์หมายเหตุ');

const clockPageNoteSrc = readFileSync(join(ROOT, 'src', 'pages', 'ClockPage.vue'), 'utf8');
const homePageNoteSrc = readFileSync(join(ROOT, 'src', 'pages', 'HomePage.vue'), 'utf8');
check(/const NOTE_FROM = '08:31'/.test(clockPageNoteSrc) &&
      /function needClockNote\(\)/.test(clockPageNoteSrc) &&
      /function onClockIn\(\)/.test(clockPageNoteSrc),
  'ClockPage: ตั้งแต่ 08:31 เปิดหน้าต่างหมายเหตุก่อนลงเวลา');
check(/id="clock-in-note"/.test(clockPageNoteSrc) &&
      /v-model="noteText"/.test(clockPageNoteSrc) &&
      /id="clock-in-note-ok"/.test(clockPageNoteSrc),
  'ClockPage: มีช่องพิมพ์หมายเหตุ + ปุ่ม "เข้างาน" ในหน้าต่าง');
check(/@click="onClockIn"/.test(clockPageNoteSrc),
  'ClockPage: ปุ่มลงเวลาเข้างานเรียก onClockIn() (ไม่ลงเวลาทันที)');
check(/\{ type, note: note === '' \? undefined : note \}|if \(note\) payload\.note = note;/.test(clockPageNoteSrc) ||
      /if \(note\) payload\.note = note;/.test(clockPageNoteSrc),
  'ClockPage: ส่ง note ไปกับ /time/check');
check(/<th>เวลาเข้า<\/th>[\s\S]{0,200}?<th>หมายเหตุ<\/th>[\s\S]{0,120}?<th>เวลาออก<\/th>/.test(clockPageNoteSrc),
  'ตารางบันทึกเวลาของเจ้าหน้าที่: คอลัมน์ "หมายเหตุ" อยู่ต่อจาก "เวลาเข้า"');
check(/<td class="note-td">/.test(clockPageNoteSrc) && /\{\{ r\.note \}\}/.test(clockPageNoteSrc),
  'ตาราง: แสดงข้อความหมายเหตุของแถวนั้น');
check(/const NOTE_FROM = '08:31'/.test(homePageNoteSrc) &&
      /function onClockIn\(\)/.test(homePageNoteSrc) &&
      /id="home-clock-in-note"/.test(homePageNoteSrc) &&
      /@click="onClockIn"/.test(homePageNoteSrc),
  'HomePage: ปุ่มเข้างานก็ถามหมายเหตุหลัง 08:30 เช่นกัน');

/* ── [51] ปุ่มอนุมัติในหน้าต่างรายละเอียดการจอง (เปิดจากมุมมองปฏิทิน) — ผู้ใช้สั่ง 4 ธ.ค. 2569 ── */
console.log('\n[51] รายละเอียดการจอง (จากปฏิทิน) มีปุ่มอนุมัติ/ไม่อนุมัติ');

const roomsPageApprSrc = readFileSync(join(ROOT, 'src', 'pages', 'RoomsPage.vue'), 'utf8');
const vehiclesPageApprSrc = readFileSync(join(ROOT, 'src', 'pages', 'VehiclesPage.vue'), 'utf8');
check(/<AppModal v-if="detailOpen" title="▭ รายละเอียดการจอง" size="lg" footer @close="detailOpen = false">/.test(roomsPageApprSrc) &&
      /v-for="\(b, bi\) in \(detail \? buttonsFor\(detail\) : \[\]\)"/.test(roomsPageApprSrc) &&
      /onRoomButton\(detail, b\.kind\)/.test(roomsPageApprSrc),
  'จองห้องประชุม: หน้าต่างรายละเอียดมีปุ่มอนุมัติ/ไม่อนุมัติ');
check(/<AppModal v-if="detail" title="▭ รายละเอียดการจอง" size="lg" footer @close="detail = null">/.test(vehiclesPageApprSrc) &&
      /v-for="\(b, bi\) in buttonsFor\(detail\)"/.test(vehiclesPageApprSrc) &&
      /onButton\(detail, b\.kind\)/.test(vehiclesPageApprSrc),
  'จองยานพาหนะ: หน้าต่างรายละเอียดมีปุ่มอนุมัติ/ไม่อนุมัติ');
check(/const fresh = bookings\.value\.find\(\(x\) => String\(x\.id\) === String\(r\.id\)\)/.test(roomsPageApprSrc) &&
      /detail\.value = fresh/.test(roomsPageApprSrc),
  'จองห้องประชุม: อนุมัติแล้วหน้าต่างรายละเอียดอัปเดตสถานะทันที');
check(/const fresh = bookings\.value\.find\(\(x\) => String\(x\.id\) === String\(r\.id\)\)/.test(vehiclesPageApprSrc) &&
      /detail\.value = fresh/.test(vehiclesPageApprSrc) &&
      /const fresh1 = bookings\.value\.find/.test(vehiclesPageApprSrc),
  'จองยานพาหนะ: อนุมัติแล้วหน้าต่างรายละเอียดอัปเดตสถานะทันที (ทั้งขั้นต้น/ขั้นสุดท้าย)');

/* ── [52] ผู้อนุมัติการจองห้องประชุม มีปุ่ม "ยกเลิก" + ยืนยันก่อนลบ (ผู้ใช้สั่ง 4 ธ.ค. 2569) ── */
console.log('\n[52] ผู้อนุมัติจองห้องประชุม: ปุ่มยกเลิกในคอลัมน์จัดการ');

check(/function canDeleteRow\(r\) \{[\s\S]{0,260}?if \(canDecideRoom\.value\) return true;/.test(roomsPageApprSrc),
  'จองห้องประชุม: ผู้อนุมัติ (ทุกขั้น) ลบ/ยกเลิกได้');
check(/v-if="canDeleteRow\(r\)"/.test(roomsPageApprSrc) &&
      /'✕ ยกเลิก'/.test(roomsPageApprSrc),
  'ตารางจองห้องประชุม: แสดงปุ่ม "ยกเลิก" ในคอลัมน์จัดการ');
check(/ยืนยันการยกเลิกการจองห้องประชุม/.test(roomsPageApprSrc) &&
      /เมื่อยืนยันแล้วรายการนี้จะถูกลบออกจากระบบ/.test(roomsPageApprSrc) &&
      /okText: 'ยืนยันการยกเลิก'/.test(roomsPageApprSrc),
  'กดยกเลิกแล้วมีหน้าต่างยืนยันการยกเลิกก่อนลบ');
check(/router\.delete\('\/room-bookings\/:id'[\s\S]{0,900}?getUserSystemLevels\(req\.user, 'room'\)\)\.length > 0/.test(opsSrc),
  'เซิร์ฟเวอร์: ผู้อนุมัติจองห้องประชุมลบรายการได้ (ขั้นใดขั้นหนึ่ง)');

/* ── [54] ฟอร์มไปราชการ: ช่องตัวเลข/จำนวนเงินพิมพ์ "," ได้ (ผู้ใช้สั่ง 4 ธ.ค. 2569) ── */
console.log('\n[54] ยื่นคำขอไปราชการ: พิมพ์เครื่องหมาย , ในช่องตัวเลข/จำนวนเงินได้');

check(/function numVal\(v\) \{[\s\S]{0,220}?replace\(\/,\/g, ''\)/.test(travel),
  'TravelForm: numVal() ตัดเครื่องหมาย , ก่อนแปลงเป็นตัวเลข');
check(/:value="f\.expense_budget_amount"[\s\S]{0,160}?type="text"/.test(travel) &&
      /:value="f\.expense_project_amount"[\s\S]{0,160}?type="text"/.test(travel) &&
      /:value="f\.expense_items\[it\.key\]"[\s\S]{0,160}?type="text"/.test(travel),
  'ช่องจำนวนเงินเป็น type="text" (พิมพ์ , ได้)');
check(/:value="f\.companions"[\s\S]{0,160}?type="text"/.test(travel),
  'ช่องจำนวนคณะ (พร้อมด้วยคณะ จำนวน N คน) พิมพ์ , ได้');
check(!/v-model\.number="f\.expense_/.test(travel) && !/v-model\.number="f\.companions"/.test(travel),
  'ไม่ใช้ v-model.number กับช่องที่ต้องรับ , (ค่าจะกลายเป็นสตริงว่าง)');
check(/expense_budget_amount: numVal\(v\.expense_budget_amount\)/.test(travel) &&
      /expense_project_amount: numVal\(v\.expense_project_amount\)/.test(travel) &&
      /companions: Math\.floor\(numVal\(v\.companions\)\)/.test(travel),
  'ตอนบันทึกแปลงค่าโดยตัด , ออกก่อนส่ง (ได้ตัวเลขจริง)');

/* 6 ธ.ค. 2569: จัดรูปแบบ x,xxx,xxx.xx ขณะพิมพ์ */
check(/function formatNumInput\(v\)/.test(travel) &&
      /replace\(\/\\B\(\?=\(\\d\{3\}\)\+\(\?!\\d\)\)\/g, ','\)/.test(travel),
  'TravelForm: formatNumInput() ใส่ , คั่นหลักพัน (ทศนิยมไม่เกิน 2 หลัก)');
check(/function formatIntInput\(v\)/.test(travel),
  'TravelForm: formatIntInput() สำหรับช่องจำนวนเต็ม (จำนวนคณะ)');
check(/:value="f\.expense_budget_amount"[\s\S]{0,200}?@input="onMoneyInput\('expense_budget_amount', \$event\)"/.test(travel) &&
      /:value="f\.expense_project_amount"[\s\S]{0,200}?@input="onMoneyInput\('expense_project_amount', \$event\)"/.test(travel) &&
      /:value="f\.expense_items\[it\.key\]"[\s\S]{0,200}?@input="onMoneyInput\('expense_items', \$event, it\.key\)"/.test(travel),
  'ช่องจำนวนเงินจัดรูปแบบอัตโนมัติขณะพิมพ์ (ทั้งฟอร์ม สพป. และสถานศึกษา)');
check(/:value="f\.companions"[\s\S]{0,160}?@input="onIntInput\('companions', \$event\)"/.test(travel),
  'ช่องจำนวนคณะจัดรูป , อัตโนมัติ');

/* ── [55] admin แก้ไขคำขอไปราชการได้ทุกสถานะ + แก้ผลการพิจารณา (ผู้ใช้สั่ง 6 ธ.ค. 2569) ── */
console.log('\n[55] admin แก้ไขคำขอไปราชการที่อนุมัติแล้ว + แก้ผลการพิจารณา');

const travelPageAdminSrc = readFileSync(join(ROOT, 'src', 'pages', 'TravelPage.vue'), 'utf8');
check(/function canEditTravel\(r\) \{\s*\n\s*if \(Auth\.isAdmin\(\)\) return true;/.test(travelPageAdminSrc),
  'TravelPage: admin เห็นปุ่มแก้ไขทุกสถานะ (แม้อนุมัติแล้ว)');
check(/const isAdminUser = computed\(\(\) => Auth\.isAdmin\(\)\)/.test(travel),
  'TravelForm: รู้ว่าผู้ใช้เป็น admin');
check(/function loadAdminApprovals\(rec\)/.test(travel) &&
      /adminAppr\.value = list\.map/.test(travel),
  'TravelForm: โหลดผลการพิจารณาเดิมมาแก้ไข (choices/reasonMap/position)');
check(/ผลการพิจารณา \(แก้ไขโดยผู้ดูแลระบบ\)/.test(travel) &&
      /id="'tf-ap-' \+ a\.level \+ '-' \+ o\.key"/.test(travel),
  'TravelForm: มีส่วนติ๊กผลการพิจารณาต่อขั้น (อนุญาต/อนุมัติ ฯลฯ)');
check(/approval_data: approvalPatch/.test(travel) &&
      /note: JSON\.stringify\(\{ choices: a\.choices, reasonMap \}\)/.test(travel),
  'TravelForm: ส่ง approval_data กลับไปพร้อมการบันทึก');
check(/const applicant = computed\(\(\) => \{[\s\S]{0,320}?r\.user_title \|\| ''/.test(travel) &&
      /const titleName = computed\(\(\) => applicant\.value\.title/.test(travel) &&
      /\{\{ applicant\.position \|\| '-' \}\}/.test(travel),
  'TravelForm: โหมดแก้ไขแสดงชื่อ/ตำแหน่งของเจ้าของรายการ (ไม่ใช่ admin)');
check(/const raw = a\.workplace \|\| a\.department \|\| a\.group/.test(travel),
  'TravelForm: กลุ่ม/หน่วยในฟอร์มแก้ไขใช้ข้อมูลเจ้าของรายการ');
check(/return schoolDisplayName\(a\.current_school \|\| a\.workplace \|\| ''\)/.test(travel),
  'TravelForm: "เขียนที่" ของสถานศึกษาใช้โรงเรียนของเจ้าของรายการ');
check(/isAdmin && b\.approval_data !== undefined/.test(readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8')),
  'เซิร์ฟเวอร์: PUT /travel/:id รับ approval_data (เฉพาะ admin)');
check(/const resubmit = wasReturned && !isAdmin;/.test(readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8')),
  'เซิร์ฟเวอร์: admin แก้ไขแล้วคงสถานะเดิม (resubmit เฉพาะเจ้าของ)');

/* 6 ธ.ค. 2569: เอกสารไปราชการแสดงจำนวนเงินแบบมี , */
const travelDocSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelDoc.vue'), 'utf8');
check(/function money\(v\)[\s\S]{0,220}?toLocaleString\('en-US', \{ minimumFractionDigits: 0, maximumFractionDigits: 2 \}\)/.test(travelDocSrc),
  'TravelDoc: จัดรูปแบบจำนวนเงินด้วย , คั่นหลักพัน');
check(/money\(ei\[k\]\)/.test(travelDocSrc) &&
      /money\(v\.expense_budget_amount\)/.test(travelDocSrc) &&
      /money\(v\.expense_project_amount\)/.test(travelDocSrc),
  'TravelDoc: ใช้ money() กับค่าใช้จ่ายทุกรายการ (รวมถึงยอดงบประมาณ/โครงการ)');

/* ── [56] ส่งต่อหนังสือจาก "หนังสือรับภายในเขต" (ผู้ใช้สั่ง 6 ธ.ค. 2569) ── */
console.log('\n[56] หนังสือรับภายในเขต: ปุ่ม "ส่งต่อ" + เลือกผู้รับ');

const fwdModalSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsForwardModal.vue'), 'utf8');
check(/id="doc-forward-btn"/.test(docsPageRegSrc) &&
      /incomingSource === 'office'/.test(docsPageRegSrc) &&
      /@click="openForward\(r\)"/.test(docsPageRegSrc),
  'DocumentsPage: ปุ่ม "ส่งต่อ" ในรายการหนังสือรับภายในเขต');
check(/<DocumentsForwardModal[\s\S]{0,200}?:doc="forwardDoc"/.test(docsPageRegSrc),
  'DocumentsPage: เปิดหน้าต่างส่งต่อพร้อมข้อมูลหนังสือ');
check(/api\.get\('\/office-staff'\)/.test(fwdModalSrc) &&
      /'fwd-pick-' \+ u\.id/.test(fwdModalSrc) &&
      /id="fwd-submit"/.test(fwdModalSrc),
  'หน้าต่างส่งต่อ: เลือกผู้รับจากรายชื่อเจ้าหน้าที่ สพป.');
check(/fd\.append\('is_dispatch', '1'\)/.test(fwdModalSrc) &&
      /fd\.append\('sender_type', 'office'\)/.test(fwdModalSrc) &&
      /fd\.append\('to_org', picked\.value\.join\(', '\)\)/.test(fwdModalSrc),
  'หน้าต่างส่งต่อ: สร้างใบส่งต่อภายใน (is_dispatch) ถึงผู้รับที่เลือก');
check(/loadAttachmentsAsFiles/.test(fwdModalSrc) && /fetch\('\/uploads\/' \+ UI\.encodePath/.test(fwdModalSrc),
  'หน้าต่างส่งต่อ: ดึงไฟล์แนบของต้นฉบับไปแนบด้วย');

/* ── [57] ป้ายแจ้งเตือนรายแท็บของเมนูหนังสือราชการ (ผู้ใช้สั่ง 8 ธ.ค. 2569) ── */
console.log('\n[57] หนังสือราชการ: ตัวเลขแจ้งเตือนบนแต่ละแท็บ');

check(/router\.get\('\/doc-badges'/.test(adminRouteUploadSrc) &&
      /incoming_school/.test(adminRouteUploadSrc) &&
      /incoming_office/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: GET /doc-badges (แยกหนังสือรับ 2 แท็บย่อย)');
check(/out\.outgoing = Number\(ret && ret\.c\) \|\| 0/.test(adminRouteUploadSrc) &&
      /out\.incoming_reg =/.test(adminRouteUploadSrc) &&
      /out\.certificate =/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: นับหนังสือส่งที่ถูกส่งกลับ + ทะเบียนรับ + หนังสือรับรอง');
check(/async function loadBadges\(\)/.test(docsPageRegSrc) &&
      /function tabBadge\(t\)/.test(docsPageRegSrc),
  'DocumentsPage: โหลดตัวเลขและฟังก์ชันป้ายต่อแท็บ');
check(/v-if="tabBadge\(t\.value\)"/.test(docsPageRegSrc) &&
      /v-if="tabBadge\(s\.key === 'school' \? 'incoming_school' : 'incoming_office'\)"/.test(docsPageRegSrc),
  'แสดงป้ายบนแท็บหลักและแท็บย่อยของหนังสือรับ');
check(/\.tab-badge \{[\s\S]{0,260}?background: var\(--danger\)/.test(docsPageRegSrc),
  'สไตล์ .tab-badge (วงกลมแดง ตัวอักษรขาว)');

/* ── [58] ฟอร์มลงทะเบียนรับหนังสือ: แนะนำคำที่เคยพิมพ์ (ผู้ใช้สั่ง 8 ธ.ค. 2569) ── */
console.log('\n[58] ลงทะเบียนรับหนังสือ: แนะนำ "หนังสือจาก" และ "ชื่อไฟล์" ที่เคยพิมพ์');

check(/router\.get\('\/doc-suggest'/.test(adminRouteUploadSrc) &&
      /kind === 'filename'/.test(adminRouteUploadSrc) &&
      /from: 'from_org', to: 'to_org', note: 'note'/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: GET /doc-suggest (จาก / ถึง / หมายเหตุ / ชื่อไฟล์)');
check(/api\.get\('\/doc-suggest\?kind=from'\)/.test(incomingFormSubjectSrc) &&
      /api\.get\('\/doc-suggest\?kind=filename'\)/.test(incomingFormSubjectSrc),
  'ฟอร์มลงทะเบียนรับหนังสือ: โหลดคำที่เคยพิมพ์ทั้ง 2 ช่อง');
check(/JSON\.parse\(raw\)/.test(adminRouteUploadSrc) &&
      /!\/\[0-9A-Za-zก-๙\]\/\.test\(v\)/.test(adminRouteUploadSrc),
  'เซิร์ฟเวอร์: ชื่อไฟล์แบบ JSON array → ตัด [ ] " ออก เหลือแต่ชื่อจริง');
check(/const fromHistory = ref\(\[\]\)/.test(incomingFormSubjectSrc) &&
      /for \(const h of fromHistory\.value\)/.test(incomingFormSubjectSrc),
  'ช่อง "หนังสือจาก": แสดงคำที่เคยพิมพ์ต่อท้ายตัวเลือกสถานศึกษา');
check(/list="if-filename-list"/.test(incomingFormSubjectSrc) &&
      /<datalist id="if-filename-list">/.test(incomingFormSubjectSrc) &&
      /v-for="n in fileNameHistory"/.test(incomingFormSubjectSrc),
  'ช่อง "ตั้งชื่อไฟล์": มี datalist แนะนำชื่อไฟล์ที่เคยตั้ง');

/* ── [59] หน้าข้อมูลพื้นฐาน: เลื่อนหัวข้อขึ้น/ลงได้อิสระ (ผู้ใช้สั่ง 8 ธ.ค. 2569) ── */
console.log('\n[59] ข้อมูลพื้นฐาน สพป.: เลื่อนหัวข้อขึ้น/ลงในโหมดแก้ไข');

const officePageSrc = readFileSync(join(ROOT, 'src', 'pages', 'OfficePage.vue'), 'utf8');
check(/function moveSection\(i, dir\)/.test(officePageSrc) &&
      /const \[row\] = arr\.splice\(i, 1\);/.test(officePageSrc),
  'OfficePage: มี moveSection() สลับตำแหน่งหัวข้อ');
check(/@click="moveSection\(i, -1\)"/.test(officePageSrc) &&
      /@click="moveSection\(i, 1\)"/.test(officePageSrc) &&
      /:disabled="i === 0"/.test(officePageSrc) &&
      /:disabled="i === draft\.length - 1"/.test(officePageSrc),
  'มีปุ่ม ↑ ขึ้น / ↓ ลง และปิดปุ่มที่หัว/ท้ายรายการ');
check(/\.map\(\(s, i\) => \(\{ \.\.\.s, sort: i \+ 1 \}\)\)/.test(officePageSrc),
  'ตอนบันทึกกำหนด sort ตามลำดับที่จัดใหม่');
check(/id: s\.id \|\| null,/.test(officePageSrc) && /id: null, key: null, title: 'หัวข้อใหม่'/.test(officePageSrc),
  'ส่ง id ของหัวข้อเดิมไปด้วย (หัวข้อใหม่ไม่มี id)');
check(/const sameOrder = savedTitles\.length === wantTitles\.length/.test(officePageSrc) &&
      /ตรวจพบลำดับหัวข้อไม่ตรงกับที่จัดไว้/.test(officePageSrc),
  'หลังบันทึก ตรวจว่าลำดับหัวข้อตรงกับที่จัดไว้ (เตือนถ้าไม่ตรง/มีชื่อซ้ำ)');

const contentRouteSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'content.js'), 'utf8');
check(/UPDATE office_sections SET title = \?, content = \?, sort = \? WHERE id = \?/.test(contentRouteSrc) &&
      /DELETE FROM office_sections WHERE id NOT IN/.test(contentRouteSrc),
  'เซิร์ฟเวอร์: บันทึกตาม id + ลบหัวข้อที่ถูกนำออก');
check(/const newKey = 'sec_'/.test(contentRouteSrc),
  'เซิร์ฟเวอร์: หัวข้อใหม่ได้ key อัตโนมัติ (กันแถวซ้ำจาก key NULL)');

/* ── [60] ตัวกรองปี พ.ศ. เริ่มต้นที่ "ทุกปี" ทุกหน้า (ผู้ใช้สั่ง 9 ธ.ค. 2569) ── */
console.log('\n[60] ตัวกรองปี พ.ศ. ของทุกหน้า เริ่มต้นที่ "ทุกปี"');

check(/year\.value = '';/.test(docsPageSrc) && !/year\.value = years\.length \? String\(years\[0\]\)/.test(docsPageSrc),
  'หนังสือราชการ: เปิดทะเบียนมาแสดงทุกปี (ไม่ล็อกปีปัจจุบัน)');

check(/const yearFilter = ref\(''\)/.test(roomsPageSrc) &&
      /<select id="rb-year"[\s\S]{0,120}?<option value="">ทุกปี<\/option>/.test(roomsPageSrc),
  'จองห้องประชุม: ตัวกรองปีเริ่มที่ "ทุกปี"');

check(/const yearFilter = ref\(''\)/.test(vehiclesPageApprSrc) &&
      /<select id="vb-year"[\s\S]{0,120}?<option value="">ทุกปี<\/option>/.test(vehiclesPageApprSrc),
  'จองยานพาหนะ: ตัวกรองปีเริ่มที่ "ทุกปี"');

check(/const year = ref\(''\)/.test(memosPageSrc) &&
      /<select id="mem-year"[\s\S]{0,120}?<option value="">ทุกปี<\/option>/.test(memosPageSrc),
  'บันทึกข้อความ: ตัวกรองปีเริ่มที่ "ทุกปี"');

check(/const year = ref\(''\)/.test(travelPageSrc) &&
      /<select id="trv-year"[\s\S]{0,120}?<option value="">ทุกปี<\/option>/.test(travelPageSrc),
  'ไปราชการ: ตัวกรองปีเริ่มที่ "ทุกปี"');

check(/const yearFilter = ref\(''\)/.test(incidentsPageSrc) &&
      /<select id="inc-year"[\s\S]{0,120}?<option value="">ทุกปี<\/option>/.test(incidentsPageSrc),
  'แจ้งเหตุ: ตัวกรองปีเริ่มที่ "ทุกปี"');

check(/const fy = ref\(''\)/.test(leavePageSrc) &&
      /<select v-if="showFy" id="lv-year"[\s\S]{0,120}?<option value="">ทุกปีงบประมาณ<\/option>/.test(leavePageSrc),
  'ขออนุญาตลา: ตัวกรองปีงบประมาณเริ่มที่ "ทุกปี"');

/* ── [61] ลงทะเบียนรับหนังสือ: ลบไฟล์เดิมที่แนบไว้ได้ (ผู้ใช้สั่ง 9 ธ.ค. 2569) ── */
console.log('\n[61] ▼ ลงทะเบียนรับหนังสือ: ลบไฟล์เดิมที่แนบไว้ได้');

check(/const removedOld = ref\(\[\]\)/.test(inFormSrc) &&
      /function removeOldFileRow\(o\)/.test(inFormSrc),
  'ฟอร์ม: มีรายการ "ไฟล์ที่ผู้ใช้กดลบ" และฟังก์ชันลบไฟล์เดิม');
check(/v-for="o in oldFileRows"[\s\S]{0,1200}?@click="removeOldFileRow\(o\)"/.test(inFormSrc),
  'แถวไฟล์เดิมมีปุ่ม ✕ ลบไฟล์');
check(/\.filter\(\(o\) => !removedOld\.value\.includes\(o\.path\)\)/.test(inFormSrc),
  'ไฟล์ที่กดลบถูกตัดออกจากรายการที่แสดง');
check(/if \(removedOld\.value\.length\) fd\.append\('remove_files', JSON\.stringify\(removedOld\.value\)\)/.test(inFormSrc),
  'ตอนบันทึกส่ง remove_files ไปกับฟอร์ม');
check(/const allOldFiles = computed/.test(inFormSrc) &&
      /allOldFiles\.value[\s\S]{0,300}?\.filter\(\(o\) => !removedOld\.value\.includes\(o\.path\)\)/.test(inFormSrc),
  'map ชื่อไฟล์จากรายการเดิมก่อน แล้วจึงตัดไฟล์ที่ถูกลบ (index ไม่เลื่อน)');

check(/const removePaths = parseRemoveList\(b\.remove_files\)/.test(adminRouteSrc) &&
      /oldFiles = allOldFiles\.filter\(function \(f\) \{ return !removePaths\.includes\(f\); \}\)/.test(adminRouteSrc),
  'เซิร์ฟเวอร์: ตัดไฟล์ที่สั่งลบออกจากรายการไฟล์เดิม');
check(/else if \(removePaths\.length\) \{/.test(adminRouteSrc) &&
      /var keepFiles = allOldNoNew\.filter/.test(adminRouteSrc),
  'เซิร์ฟเวอร์: ลบไฟล์เดิมได้แม้ไม่ได้แนบไฟล์ใหม่');
check(/for \(const p of removedOldFiles\) deleteUploadedFile\(p\)/.test(adminRouteSrc),
  'เซิร์ฟเวอร์: ลบไฟล์จริงบนดิสก์หลัง UPDATE สำเร็จ');

/* ── [62] จองยานพาหนะ: เจ้าของ "ขอยกเลิก" → เจ้าหน้าที่อนุมัติยกเลิกแล้วลบ (ผู้ใช้สั่ง 11 ธ.ค. 2569) ── */
console.log('\n[62] จองยานพาหนะ: ขอยกเลิก → เจ้าหน้าที่อนุมัติ → ลบรายการ');

check(/async function requestCancel\(r\)/.test(vehiclesPageApprSrc) &&
      /api\.put\(`\/vehicle-bookings\/\$\{r\.id\}\/cancel-request`/.test(vehiclesPageApprSrc),
  'หน้าเว็บ: เจ้าของส่งคำขอยกเลิกไปที่ /cancel-request');
check(/async function confirmCancelRequest\(r\)/.test(vehiclesPageApprSrc) &&
      /api\.put\(`\/vehicle-bookings\/\$\{r\.id\}\/cancel-confirm`/.test(vehiclesPageApprSrc),
  'หน้าเว็บ: เจ้าหน้าที่อนุมัติยกเลิกผ่าน /cancel-confirm');
check(/function canRequestCancel\(r\)/.test(vehiclesPageApprSrc) &&
      /if \(Auth\.isAdmin\(\) \|\| canApproveLevel\(1\)\) return false;/.test(vehiclesPageApprSrc) &&
      /return String\(r\.cancel_status \|\| ''\) !== 'cancel_requested';/.test(vehiclesPageApprSrc),
  'ปุ่ม "ขอยกเลิก" แสดงเฉพาะเจ้าของที่ยังไม่ได้ส่งคำขอ');
check(/function canConfirmCancel\(r\)/.test(vehiclesPageApprSrc) &&
      /return canDecideVehicle\.value && String\(r\.cancel_status \|\| ''\) === 'cancel_requested';/.test(vehiclesPageApprSrc),
  'ปุ่ม "อนุมัติยกเลิก" แสดงเฉพาะเจ้าหน้าที่ผู้ดูแลการจอง');
check(/function canCancelRow\(r\) \{\s*return Auth\.isAdmin\(\) \|\| canApproveLevel\(1\);/.test(vehiclesPageApprSrc),
  'เจ้าของไม่ลบรายการเองแล้ว — ใช้ปุ่มขอยกเลิกแทน');
check(/✕ ขอยกเลิก/.test(vehiclesPageApprSrc) && /✓ อนุมัติยกเลิก/.test(vehiclesPageApprSrc),
  'มีปุ่ม "✕ ขอยกเลิก" และ "✓ อนุมัติยกเลิก" ในคอลัมน์จัดการ');
check(/↻ ขอยกเลิก/.test(vehiclesPageApprSrc) && /isCancelRequested\(r\)/.test(vehiclesPageApprSrc),
  'แสดงป้าย "ขอยกเลิก" เมื่อมีคำขอค้าง');

check(/router\.put\('\/vehicle-bookings\/:id\/cancel-request'/.test(opsSrc) &&
      /UPDATE vehicle_bookings SET cancel_status = 'cancel_requested' WHERE id = \?/.test(opsSrc),
  'เซิร์ฟเวอร์: บันทึกคำขอยกเลิก (cancel_status)');
check(/router\.put\('\/vehicle-bookings\/:id\/cancel-confirm'/.test(opsSrc) &&
      /getUserSystemLevels\(req\.user, 'vehicle'\)\)\.length > 0/.test(opsSrc),
  'เซิร์ฟเวอร์: เฉพาะเจ้าหน้าที่ผู้ดูแลการจองยานพาหนะ/admin อนุมัติยกเลิกได้');
const cancelConfirmSrc = opsSrc.slice(opsSrc.indexOf("router.put('/vehicle-bookings/:id/cancel-confirm'"));
const cancelConfirmBlock = cancelConfirmSrc.slice(0, cancelConfirmSrc.indexOf('\n});'));
check(/DELETE FROM vehicle_bookings WHERE id = \?/.test(cancelConfirmBlock) &&
      /notifyVehicleCancelled\(notifyRow, req\.user\.full_name\)/.test(cancelConfirmBlock),
  'เซิร์ฟเวอร์: อนุมัติแล้วลบรายการ + แจ้ง Telegram ผู้จองและพนักงานขับรถ');
check(!/approveRequest\(/.test(cancelConfirmBlock),
  'เซิร์ฟเวอร์: การอนุมัติยกเลิกไม่ผ่านขั้นอนุมัติ (approveRequest)');
check(/'vehicle_bookings', 'cancel_status'/.test(dbSrc),
  'ฐานข้อมูล: มีคอลัมน์ cancel_status (schema + migration)');

/* ── [63] เอกสารบันทึกการขอใช้ยานพาหนะ: แสดงเวลาเริ่ม/สิ้นสุดต่อท้ายวันที่ (ผู้ใช้สั่ง 11 ธ.ค. 2569) ── */
console.log('\n[63] ▭ บันทึกการขอใช้ยานพาหนะ: มี "ตั้งแต่เวลา" / "ถึงเวลา"');

const vehicleDocSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'VehicleDoc.vue'), 'utf8');
check(/function docTime\(t\)/.test(vehicleDocSrc),
  'มีตัวช่วยแสดงเวลาในเอกสาร (ไม่มีค่า = "-")');
check(/L\('ตั้งแต่วันที่', `\$\{UI\.thaiFullDate\(r\.date\)\}\s+ตั้งแต่เวลา \$\{docTime\(r\.start_time\)\}`\)/.test(vehicleDocSrc),
  'แถว "ตั้งแต่วันที่" ต่อท้ายด้วย "ตั้งแต่เวลา" + เวลาเริ่ม');
check(/L\('ถึงวันที่', `\$\{[^}]*\}  ถึงเวลา \$\{docTime\(r\.end_time\)\}`\)/.test(vehicleDocSrc),
  'แถว "ถึงวันที่" ต่อท้ายด้วย "ถึงเวลา" + เวลาสิ้นสุด');

/* ── [64] snapshot ตัวตนเจ้าหน้าที่: เปลี่ยนลายเซ็น/ลบเจ้าหน้าที่แล้วเอกสารเก่าต้องไม่เปลี่ยน ── */
console.log('\n[64] snapshot ตัวตนเจ้าหน้าที่ (เปลี่ยนลายเซ็น/ลบเจ้าหน้าที่ → เอกสารเก่าไม่เปลี่ยน)');

const snapshotLibSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'user-snapshot.js'), 'utf8');
check(/signature/.test(snapshotLibSrc) && /applyRequesterSnapshot/.test(snapshotLibSrc),
  'มี lib/user-snapshot.js เก็บ/ทาซ้ำ ลายเซ็นของผู้ใช้');

const reqSnapshotSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8');
check(/userSnapshot\.snapshotUser\(req\.user\)/.test(reqSnapshotSrc.slice(reqSnapshotSrc.indexOf("router.post('/leaves'"))) ||
  (reqSnapshotSrc.match(/userSnapshot\.snapshotUser\(req\.user\)/g) || []).length >= 3,
  'ใบลา/ไปราชการ/บันทึกข้อความ: บันทึก snapshot ตอนยื่น');
check(/FROM leave_requests l\s*\n?\s*LEFT JOIN users u/.test(reqSnapshotSrc),
  'GET /leaves ใช้ LEFT JOIN users (ผู้ใช้ถูกลบแล้วยังเห็นรายการ)');
check(/FROM travel_requests t LEFT JOIN users u/.test(reqSnapshotSrc),
  'GET /travel ใช้ LEFT JOIN users');
check(/FROM memos m LEFT JOIN users u/.test(reqSnapshotSrc),
  'GET /memos ใช้ LEFT JOIN users');
check((reqSnapshotSrc.match(/applyRequesterSnapshot\(/g) || []).length >= 3,
  'GET รายการทั้ง 3 ระบบ ทับค่าด้วย snapshot');

const opsSnapshotSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'ops.js'), 'utf8');
check(/INSERT INTO vehicle_bookings[\s\S]{0,300}requester_snapshot/.test(opsSnapshotSrc),
  'จองยานพาหนะ: บันทึก requester_snapshot');
check(/INSERT INTO room_bookings[\s\S]{0,300}requester_snapshot/.test(opsSnapshotSrc),
  'จองห้องประชุม: บันทึก requester_snapshot');
check(/INSERT INTO disasters[\s\S]{0,400}requester_snapshot/.test(opsSnapshotSrc),
  'แจ้งเหตุ: บันทึก requester_snapshot');
check(/INSERT INTO time_records \(user_id, date, clock_in[\s\S]{0,200}requester_snapshot/.test(opsSnapshotSrc),
  'ลงเวลา: บันทึก requester_snapshot');
check(/FROM vehicle_bookings v LEFT JOIN users u/.test(opsSnapshotSrc) &&
  /FROM room_bookings r LEFT JOIN users u/.test(opsSnapshotSrc) &&
  /FROM time_records t\s*\n?\s*LEFT JOIN users u/.test(opsSnapshotSrc) &&
  /FROM disasters i LEFT JOIN users u/.test(opsSnapshotSrc),
  'รายการยานพาหนะ/ห้องประชุม/ลงเวลา/แจ้งเหตุ ใช้ LEFT JOIN users');
check(/applyRequesterSnapshot\(row, \{[\s\S]{0,300}req_signature/.test(opsSnapshotSrc),
  'เอกสารยานพาหนะใช้ snapshot ของผู้ขอ');

const cleanupSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'cleanup.js'), 'utf8');
check(!/DELETE FROM leave_requests WHERE user_id/.test(cleanupSrc) &&
  !/DELETE FROM travel_requests WHERE user_id/.test(cleanupSrc) &&
  !/DELETE FROM memos WHERE user_id/.test(cleanupSrc) &&
  !/DELETE FROM vehicle_bookings WHERE user_id/.test(cleanupSrc) &&
  !/DELETE FROM room_bookings WHERE user_id/.test(cleanupSrc) &&
  !/DELETE FROM time_records WHERE user_id/.test(cleanupSrc) &&
  !/DELETE FROM disasters WHERE user_id/.test(cleanupSrc),
  'purgeUser ไม่ลบคำขอ/เอกสารที่ออกไปแล้ว');

const adminDelSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
const adminDeleteBlock = adminDelSrc.slice(adminDelSrc.indexOf("router.delete('/staff/:id'"), adminDelSrc.indexOf("router.delete('/staff/:id'") + 1600);
check(/ห้ามลบไฟล์ลายเซ็น/.test(adminDeleteBlock) && !/if \(u\.signature\) deleteUploadedFile/.test(adminDeleteBlock),
  'ลบเจ้าหน้าที่: ไม่ลบไฟล์ลายเซ็น (เอกสารเก่ายังใช้ได้)');

const approvalsSnapshotSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'approvals.js'), 'utf8');
check(/signature: user\.signature/.test(approvalsSnapshotSrc) && /first_name: user\.first_name/.test(approvalsSnapshotSrc),
  'approveRequest เก็บชื่อ/นามสกุล/ลายเซ็นของผู้อนุมัติไว้ใน approval_data');

const leaveDocSnapshotSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveDoc.vue'), 'utf8');
check(/r\.value\.user_signature \|\| userData\.value\.signature/.test(leaveDocSnapshotSrc),
  'ใบลา: ใช้ลายเซ็นจาก snapshot ก่อนข้อมูลปัจจุบัน');
check(/r\.delegate_name \|\| delegateName/.test(leaveDocSnapshotSrc),
  'ใบลา: ใช้ชื่อผู้รับมอบหมายงานจาก snapshot ก่อนข้อมูลปัจจุบัน');

const dbSnapshotSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
check((dbSnapshotSrc.match(/requester_snapshot'?/g) || []).length >= 6,
  'ฐานข้อมูล: มีคอลัมน์ requester_snapshot ครบทุกตารางคำขอ');

/* ── [66] เก็บคีย์เวิร์ด เรื่อง/หนังสือจาก/ถึง/หมายเหตุ ไว้แนะนำตลอด (ผู้ใช้สั่ง 15 ธ.ค. 2569) ── */
console.log('\n[66] เก็บคีย์เวิร์ด เรื่อง/หนังสือจาก/ถึง/หมายเหตุ ไว้แนะนำตลอด');

const dbKeywordsSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
check(/doc_keywords/.test(dbKeywordsSrc) && /backfillDocKeywords/.test(dbKeywordsSrc),
  'ฐานข้อมูล: มีตาราง doc_keywords + backfill คีย์เวิร์ดจากหนังสือเดิม');

const adminKeywordsSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
check((adminKeywordsSrc.match(/docKeywords\.record\(/g) || []).length >= 2,
  'เซิร์ฟเวอร์: บันทึกคีย์เวิร์ดตอนสร้างและแก้ไขหนังสือ');
check(/FIELD_BY_KIND = \{ from: 'from_org', to: 'to_org', note: 'note', title: 'title' \}/.test(adminKeywordsSrc),
  'เซิร์ฟเวอร์: /doc-suggest รองรับ kind=to / note / title');
check(/docKeywords\.mergeWithDocuments\('title'/.test(adminKeywordsSrc),
  'เซิร์ฟเวอร์: ช่อง "เรื่อง" รวมคีย์เวิร์ดถาวรด้วย');

const outgoingKwSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsOutgoingFormModal.vue'), 'utf8');
check(/id="of-to-list"/.test(outgoingKwSrc) && /list="of-to-list"/.test(outgoingKwSrc) &&
  /doc-suggest\?kind=to/.test(outgoingKwSrc),
  'ฟอร์มลงทะเบียนหนังสือส่ง: ช่อง "ถึง" แนะนำคำที่เคยพิมพ์');
check(/id="of-note-list"/.test(outgoingKwSrc) && /list="of-note-list"/.test(outgoingKwSrc) &&
  /doc-suggest\?kind=note/.test(outgoingKwSrc),
  'ฟอร์มลงทะเบียนหนังสือส่ง: ช่อง "หมายเหตุ" แนะนำคำที่เคยพิมพ์');

const incomingKwSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsIncomingFormModal.vue'), 'utf8');
check(/id="if-note-list"/.test(incomingKwSrc) && /list="if-note-list"/.test(incomingKwSrc) &&
  /doc-suggest\?kind=note/.test(incomingKwSrc),
  'ฟอร์มลงทะเบียนรับหนังสือ: ช่อง "หมายเหตุ" แนะนำคำที่เคยพิมพ์');

const formKwSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsFormModal.vue'), 'utf8');
check(/id="df-subject-list"/.test(formKwSrc) &&
  (formKwSrc.match(/list="df-subject-list"/g) || []).length >= 2,
  'ฟอร์มคำสั่ง/รับรอง/เกียรติบัตร: ช่อง "เรื่อง" แนะนำคำที่เคยพิมพ์');
check(/id="df-note-list"/.test(formKwSrc) && /list="df-note-list"/.test(formKwSrc) &&
  /doc-suggest\?kind=note/.test(formKwSrc),
  'ฟอร์มคำสั่ง/รับรอง/เกียรติบัตร: ช่อง "หมายเหตุ" แนะนำคำที่เคยพิมพ์');

const docsViewKwSrc = readFileSync(join(ROOT, 'src', 'views', 'DocumentsView.js'), 'utf8');
check(/id: 'send-note-list'/.test(docsViewKwSrc) && /list: 'send-note-list'/.test(docsViewKwSrc) &&
  /id: 'postal-note-list'/.test(docsViewKwSrc) && /list: 'postal-note-list'/.test(docsViewKwSrc),
  'ฟอร์มส่งหนังสือ/ส่งไปรษณีย์: ช่อง "หมายเหตุ" แนะนำคำที่เคยพิมพ์');
check(/api\.get\('\/doc-suggest\?kind=note'\)/.test(docsViewKwSrc),
  'ฟอร์มส่งหนังสือ/ส่งไปรษณีย์: โหลดคำแนะนำหมายเหตุจาก /doc-suggest');

/* ── [65] ▲ ส่งหนังสือไปสถานศึกษา: ช่อง "ตั้งชื่อไฟล์" ต่อแถวไฟล์แนบ (ผู้ใช้สั่ง 15 ธ.ค. 2569) ── */
console.log('\n[65] ▲ ส่งหนังสือไปสถานศึกษา: ช่อง "ตั้งชื่อไฟล์" ต่อแถวไฟล์แนบ');

const docsViewFileSrc = readFileSync(join(ROOT, 'src', 'views', 'DocumentsView.js'), 'utf8');
check(/api\.get\('\/doc-suggest\?kind=filename'\)/.test(docsViewFileSrc),
  'ฟอร์มส่งหนังสือ: โหลดชื่อไฟล์ที่เคยตั้งเป็นคำแนะนำ (/doc-suggest?kind=filename)');
check(/id: 'send-filename-list'/.test(docsViewFileSrc) &&
  /fileNameHistory\.map\(function \(n\) \{ return UI\.h\('option'/.test(docsViewFileSrc),
  'ฟอร์มส่งหนังสือ: มี <datalist id="send-filename-list"> แนะนำชื่อไฟล์');
check(/placeholder: 'ตั้งชื่อไฟล์ \(ไม่บังคับ\)'/.test(docsViewFileSrc) &&
  /list: 'send-filename-list'/.test(docsViewFileSrc),
  'ฟอร์มส่งหนังสือ: แต่ละแถวไฟล์แนบมีช่อง "ตั้งชื่อไฟล์ (ไม่บังคับ)"');
check(/sendFileNames[\s\S]{0,400}?fd\.append\('files', fi\.files\[0\]\)[\s\S]{0,200}?file_names', JSON\.stringify\(sendFileNames\)/.test(docsViewFileSrc),
  'ฟอร์มส่งหนังสือ: ส่ง file_names เรียงตรงกับไฟล์ที่แนบจริง (เฉพาะแถวที่มีไฟล์)');
check(!/fileInputs\.forEach\(function\(fi\) \{ if \(fi\.files\[0\]\) fd\.append\('files'/.test(docsViewFileSrc),
  'ฟอร์มส่งหนังสือ: ไม่เหลือลูปเดิมที่ส่งเฉพาะไฟล์โดยไม่มีชื่อ');

/* ── [67] กันพนักงานขับรถซ้ำ: ชื่อ + วันที่ + เวลา ตรงกับรายการอื่น → แจ้งเตือนและบล็อก (ผู้ใช้สั่ง 17 ธ.ค. 2569) ── */
console.log('\n[67] กันพนักงานขับรถซ้ำ — ฟอร์มจองยานพาหนะ + หน้าอนุมัติขั้นต้น');

const opsDriverSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'ops.js'), 'utf8');
check(/async function findDriverClash\(/.test(opsDriverSrc) &&
  /TRIM\(COALESCE\(v\.driver_name, ''\)\) = \?/.test(opsDriverSrc) &&
  /v\.status IN \('pending','approved'\)/.test(opsDriverSrc),
  'เซิร์ฟเวอร์: findDriverClash เทียบชื่อพนักงานขับรถ + วันที่ + เวลา (pending/approved)');
check(/res\.json\(\{ conflicts: hit \? \[hit\] : \[\], driverConflict: dHit \|\| null \}\)/.test(opsDriverSrc),
  'เซิร์ฟเวอร์: /vehicle-bookings/conflicts คืน driverConflict');
check(/const dClash = await findDriverClash\(driverNameVal, b\.date/.test(opsDriverSrc) &&
  /พนักงานขับรถคนนี้มีรายการซ้ำ/.test(opsDriverSrc),
  'เซิร์ฟเวอร์: POST /vehicle-bookings กันพนักงานขับรถซ้ำ → 409');
check(/const assignDriverName = String\(driver_name \|\| ''\)\.trim\(\);[\s\S]{0,260}?const dClash = await findDriverClash\(assignDriverName/.test(opsDriverSrc),
  'เซิร์ฟเวอร์: อนุมัติขั้นต้นเลือกพนักงานขับรถซ้ำ → 409');
check(/if \(driverName\) \{\r?\n    const dClash = await findDriverClash\(driverName, date, dateTo/.test(opsDriverSrc),
  'เซิร์ฟเวอร์: แก้ไขการจองเปลี่ยนพนักงานขับรถซ้ำ → 409');

const vehPageSrc = readFileSync(join(ROOT, 'src', 'pages', 'VehiclesPage.vue'), 'utf8');
check(/const driverConflict = ref\(null\)/.test(vehPageSrc) &&
  /api\.get\('\/vehicle-bookings\/conflicts\?' \+ q\.toString\(\)\)[\s\S]{0,120}?res\.driverConflict/.test(vehPageSrc),
  'ฟอร์มจองยานพาหนะ: เรียก /vehicle-bookings/conflicts ด้วย driver_name แล้วอ่าน driverConflict');
check(/driver_name: name,\r?\n      date,/.test(vehPageSrc) &&
  /self_drive, bk\.value\.driver_name, bk\.value\.date, bk\.value\.date_to, bk\.value\.start_time, bk\.value\.end_time/.test(vehPageSrc),
  'ฟอร์มจองยานพาหนะ: เช็คซ้ำเมื่อเปลี่ยนชื่อพนักงานขับรถ/วันที่/เวลา และเมื่อติ๊กขอขับรถ');
check(/id="vb-booking-driver-conflict"/.test(vehPageSrc) &&
  /พนักงานขับรถคนนี้มีรายการซ้ำ/.test(vehPageSrc),
  'ฟอร์มจองยานพาหนะ: แสดงคำเตือน "พนักงานขับรถคนนี้มีรายการซ้ำ"');
check(/:disabled="bookingSaving \|\| conflict\.length > 0 \|\| driverChecking \|\| !!driverConflict"/.test(vehPageSrc),
  'ฟอร์มจองยานพาหนะ: ปุ่ม "ส่งคำขอยืม" ถูกปิดเมื่อพนักงานขับรถซ้ำ');
check(/const l1DriverConflict = ref\(null\)/.test(vehPageSrc) &&
  /id="vb-driver-conflict"/.test(vehPageSrc) &&
  /exclude: r\.id/.test(vehPageSrc),
  'หน้าอนุมัติขั้นต้น: แสดงคำเตือนพนักงานขับรถซ้ำ (ไม่นับรายการตัวเอง)');
check(/:disabled="l1Saving \|\| l1DriverChecking \|\| !!l1DriverConflict"/.test(vehPageSrc),
  'หน้าอนุมัติขั้นต้น: ปุ่มอนุมัติขั้นต้นถูกปิดเมื่อพนักงานขับรถซ้ำ');

/* ── [68] เลขหนังสือรับของหนังสือจากโรงเรียน: ยังไม่ออกเลขจนกว่าจะลงทะเบียน + เลขถัดไปต่อจากทะเบียนหนังสือรับ (ผู้ใช้สั่ง 17 ธ.ค. 2569) ── */
console.log('\n[68] โรงเรียนส่งหนังสือถึง สพป.: ยังไม่มีเลขหนังสือรับจนกดลงทะเบียน + เลขถัดไปจากทะเบียนหนังสือรับ');

const adminRegSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
check(!/autoRegNo = await nextDocNo\('documents', 'reg_no'\)/.test(adminRegSrc),
  'เซิร์ฟเวอร์: ไม่รันเลขหนังสือรับอัตโนมัติตอนโรงเรียนส่งหนังสือ (POST /documents)');
check(/WHERE is_registered = 1"\s*\n?\s*\+ " AND \(doc_type = 'incoming' OR \(doc_type = 'outgoing' AND sender_type = 'school'\)\)"/.test(adminRegSrc) ||
  /is_registered = 1[\s\S]{0,160}?doc_type = 'incoming' OR \(doc_type = 'outgoing' AND sender_type = 'school'\)/.test(adminRegSrc),
  'เซิร์ฟเวอร์: เลขหนังสือรับถัดไป (/next-doc-no) = เลขล่าสุดในทะเบียนหนังสือรับ (incoming + outgoing/sender school ที่ลงทะเบียนแล้ว) + 1');

const dbRegSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
check(/clearUnregisteredSchoolRegNo/.test(dbRegSrc) &&
  /SET reg_no = ''[\s\S]{0,160}?sender_type = 'school'[\s\S]{0,140}?COALESCE\(is_registered, 0\) = 0/.test(dbRegSrc),
  'ฐานข้อมูล: migration ล้างเลขหนังสือรับเก่าของหนังสือจากโรงเรียนที่ยังไม่ลงทะเบียน');

const docsPageRegNoSrc = readFileSync(join(ROOT, 'src', 'pages', 'DocumentsPage.vue'), 'utf8');
check(/Number\(r\.is_registered\) === 1 && r\.reg_no/.test(docsPageRegNoSrc),
  'หน้าเว็บ: คอลัมน์ "เลขหนังสือรับ" ใน ▼ หนังสือรับ แสดงเฉพาะเมื่อลงทะเบียนแล้ว (ก่อนหน้านั้น "-")');

/* ── [69] ทะเบียนหนังสือรับ: เรียงตามเลขหนังสือรับล่าสุดขึ้นบนสุด (ผู้ใช้สั่ง 17 ธ.ค. 2569) ── */
console.log('\n[69] ทะเบียนหนังสือรับ: เรียงตามเลขหนังสือรับล่าสุด (ค่ามากสุด) ขึ้นบนสุด');

const adminRegOrderSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
const regRouteSrc = adminRegOrderSrc.slice(
  adminRegOrderSrc.indexOf("router.get('/my-incoming-registered'"),
  adminRegOrderSrc.indexOf("router.get('/my-outgoing-registered'"),
);
check(/ORDER BY \(TRIM\(COALESCE\(d\.reg_no, ''\)\) REGEXP '\^\[0-9\]\+\$'\) DESC/.test(regRouteSrc) &&
  /CAST\(TRIM\(d\.reg_no\) AS UNSIGNED\) ELSE 0 END DESC/.test(regRouteSrc),
  'เซิร์ฟเวอร์: /my-incoming-registered เรียงตามเลขหนังสือรับตัวเลขมาก→น้อย (ไม่ใช่ตาม id)');

/* ── [70] ทะเบียนหนังสือรับ: ปุ่มส่งไปรษณีย์ภายในเขต + ปุ่มแก้ไขเปิดฟอร์มลงทะเบียนรับหนังสือ (ผู้ใช้แจ้ง 17 ธ.ค. 2569) ── */
console.log('\n[70] ทะเบียนหนังสือรับ: ปุ่ม ✉️ ส่งไปรษณีย์ภายในเขต + ปุ่ม ✎ แก้ไขเปิด ▼ ลงทะเบียนรับหนังสือ');

const docsPageBtnsSrc = readFileSync(join(ROOT, 'src', 'pages', 'DocumentsPage.vue'), 'utf8');
const docsViewBtnsSrc = readFileSync(join(ROOT, 'src', 'views', 'DocumentsView.js'), 'utf8');
check(/DocumentsView\.openPostalFromRegistry\(r\)/.test(docsPageBtnsSrc) &&
  /async openPostalFromRegistry\(row\)/.test(docsViewBtnsSrc),
  'ปุ่มซองจดหมายในทะเบียนหนังสือรับ → มีฟังก์ชัน openPostalFromRegistry จริง');
check(/loadDocAttachmentEntries\(row\)/.test(docsViewBtnsSrc) &&
  /new File\(\[blob\], postalFileDisplayName/.test(docsViewBtnsSrc) &&
  /await this\.openPostalForm\(files, \{/.test(docsViewBtnsSrc),
  'openPostalFromRegistry: ดึงไฟล์แนบของหนังสือเป็น File พร้อมชื่อไฟล์ (givenName) + เติมข้อมูลต้นฉบับแล้วเปิดฟอร์มส่งไปรษณีย์');
check(/currentType\.value === 'incoming' \|\| currentType\.value === 'incoming_reg'/.test(docsPageBtnsSrc) &&
  /String\(row\.sender_type \|\| ''\) === 'school'[\s\S]{0,80}?openIncomingForm\(row\)/.test(docsPageBtnsSrc),
  'ปุ่ม ✎ ของหนังสือจากโรงเรียนในแท็บหนังสือรับ/ทะเบียนหนังสือรับ → เปิดฟอร์ม ▼ ลงทะเบียนรับหนังสือ');

/* ── [71] ลบหนังสือแยกฝั่งต้นทาง/ปลายทาง — อีกฝ่ายยังเห็นรายการเหมือนเดิม (ผู้ใช้สั่ง 17 ธ.ค. 2569) ── */
console.log('\n[71] ลบหนังสือแยกฝั่งต้นทาง/ปลายทาง (document_hides)');

const dbHideSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
check(/document_hides/.test(dbHideSrc) && /side/.test(dbHideSrc) && /party/.test(dbHideSrc),
  'ฐานข้อมูล: มีตาราง document_hides เก็บการลบแยกฝั่ง (sender / recipient)');

const adminHideSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
check(/function docRecipientParty\(user\)/.test(adminHideSrc) &&
  /INSERT IGNORE INTO document_hides \(document_id, side, party, created_by\)/.test(adminHideSrc),
  'เซิร์ฟเวอร์: DELETE /documents/:id?side=sender|recipient บันทึกการซ่อนแทนการลบแถวจริง');
check((adminHideSrc.match(/FROM document_hides h WHERE h\.document_id = d\.id AND h\.side = 'sender'/g) || []).length >= 2 &&
  (adminHideSrc.match(/FROM document_hides h WHERE h\.document_id = d\.id AND h\.side = 'recipient'/g) || []).length >= 3,
  'เซิร์ฟเวอร์: กรองรายการที่ถูกซ่อนในหนังสือส่ง/หนังสือรับ/ทะเบียนหนังสือรับและ badge');

const opsHideSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'ops.js'), 'utf8');
check(/FROM document_hides h WHERE h\.document_id = d\.id AND h\.side = 'recipient'/.test(opsHideSrc),
  'เซิร์ฟเวอร์: นับหนังสือยังไม่อ่านหน้าแรก (documentsUnread) ไม่รวมรายการที่ปลายทางลบแล้ว');

const docsPageHideSrc = readFileSync(join(ROOT, 'src', 'pages', 'DocumentsPage.vue'), 'utf8');
check(/const side = \(t === 'outgoing' \|\| t === 'outgoing_reg'\) \? 'sender'/.test(docsPageHideSrc) &&
  /\?side=' \+ side/.test(docsPageHideSrc),
  'หน้าเว็บ: ปุ่มลบส่ง side=sender (หนังสือส่ง) / side=recipient (หนังสือรับ) ให้เซิร์ฟเวอร์');
/* ── [72] แบบฟอร์มบันทึกข้อความ: วันที่กึ่งกลางหัวเรื่อง + เอาเส้นใต้ส่วนเรียนออก (ผู้ใช้สั่ง 17 ธ.ค. 2569) ── */
console.log('\n[72] บันทึกข้อความ: วันที่กึ่งกลาง "บันทึกข้อความ" + เอาเส้นใต้ส่วนเรียนออก');

const memoDocLayoutSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'MemoDoc.vue'), 'utf8');
check(/class="memo-date-center"/.test(memoDocLayoutSrc) &&
  /\.memo-date-center \{[\s\S]{0,240}?left: 0;[\s\S]{0,80}?right: 0;[\s\S]{0,160}?text-align: center;[\s\S]{0,200}?transform: translateX\(20px\);/.test(memoDocLayoutSrc),
  'วันที่ถูกจัดกึ่งกลางส่วนหัวเต็มความกว้างฟอร์ม (left:0; right:0) + ขยับขวาอีก 20px (translateX(20px))');
check(!/class="memo-divider"/.test(memoDocLayoutSrc),
  'นำเส้นใต้ (memo-divider) ใต้ส่วน "เรียน" ออกแล้ว');
/* ── [73] ✎ แก้ไขข้อมูลเจ้าหน้าที่: ปุ่ม 📣 ทดสอบส่งข้อความ Telegram ต่อจากช่อง Chat ID (ผู้ใช้สั่ง 17 ธ.ค. 2569) ── */
console.log('\n[73] แก้ไขข้อมูลเจ้าหน้าที่: ปุ่มทดสอบส่งข้อความ Telegram ต่อจาก Telegram Chat ID');

const staffEditTgSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'StaffEditModal.vue'), 'utf8');
check(/<label>Telegram Chat ID<\/label>[\s\S]{0,400}?id="ed-test-telegram"[\s\S]{0,900}?สิทธิ์การใช้งาน/.test(staffEditTgSrc),
  'ปุ่ม #ed-test-telegram อยู่ต่อจากส่วน Telegram Chat ID (ก่อนช่องสิทธิ์การใช้งาน)');
check(/async function testTelegram\(\)/.test(staffEditTgSrc) &&
  /api\.post\(`\/staff\/\$\{u\.value\.id\}\/test-telegram`/.test(staffEditTgSrc) &&
  /telegram_token: token,[\s\S]{0,80}?telegram_chat_id: chatId/.test(staffEditTgSrc) &&
  /:disabled="testingTelegram"/.test(staffEditTgSrc),
  'testTelegram: ส่ง Token/Chat ID จากฟอร์มไป POST /staff/:id/test-telegram + ปิดปุ่มระหว่างส่ง');
check(/กรุณากรอก Telegram Token Key และ Telegram Chat ID ก่อนทดสอบ/.test(staffEditTgSrc),
  'เตือนเมื่อยังไม่ได้กรอก Token/Chat ID ก่อนกดทดสอบ');

const adminStaffTgSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
check(/router\.post\('\/staff\/:id\/test-telegram', auth\.requireAdmin/.test(adminStaffTgSrc) &&
  /telegram\.sendTelegram\(\{ token, chatId, text \}\)/.test(adminStaffTgSrc) &&
  /String\(b\.telegram_token \|\| row\.telegram_token/.test(adminStaffTgSrc),
  'เซิร์ฟเวอร์: POST /staff/:id/test-telegram (admin) ใช้ค่าจากฟอร์มก่อน แล้ว fallback ค่าที่บันทึกไว้');

/* ── [74] ส่งต่อคำขอลาไปยังผู้อนุมัติที่เลือกได้ (ผู้ใช้สั่ง 18 ธ.ค. 2569) ── */
console.log('\n[74] ส่งต่อคำขอลาไปยังผู้อนุมัติที่เลือกได้ (เลือกผู้อนุมัติขั้นต้น / เลือกผู้อนุมัติ)');

const reqChooseSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8');
const approvalsChooseSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'approvals.js'), 'utf8');
const dbChooseSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
const telegramChooseSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'telegram.js'), 'utf8');
const opsChooseSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'ops.js'), 'utf8');
check(/router\.get\('\/leave\/approver-candidates', auth\.requireAuth/.test(reqChooseSrc) &&
  /leaveApproverCandidates\(scope, 2\)/.test(reqChooseSrc) &&
  /leaveApproverCandidates\(scope, 3\)/.test(reqChooseSrc),
  'เซิร์ฟเวอร์: มี GET /leave/approver-candidates แยก scope office/school และ level 2/3');
check(/leaveApproverCandidates\(scope, level\)/.test(approvalsChooseSrc) &&
  /leaveLevelsForRequest\(row\)/.test(approvalsChooseSrc) &&
  /leaveApproverIdsForRequest\(row, level\)/.test(approvalsChooseSrc),
  'approvals: รายชื่อตัวเลือกจากคอลัมน์ ❷/❸ + สายของคำขอรองรับผู้อนุมัติที่ถูกเลือก');
check(/chosen_level2_id/.test(dbChooseSrc) && /chosen_level3_id/.test(dbChooseSrc),
  'ฐานข้อมูล: leave_requests มีคอลัมน์ chosen_level2_id / chosen_level3_id');
check(/UPDATE leave_requests SET chosen_level2_id = \?/.test(reqChooseSrc) &&
  /UPDATE leave_requests SET chosen_level3_id = \?/.test(reqChooseSrc) &&
  /Number\(\(req\.body \|\| \{\}\)\.chosen_level3_id\) \|\| 0/.test(reqChooseSrc),
  'เซิร์ฟเวอร์: บันทึกผู้อนุมัติขั้นต้นตอนตรวจสอบ และผู้อนุมัติตอนอนุมัติขั้นต้น');
check(/Number\(b\.chosen_level3_id\)/.test(telegramChooseSrc) &&
  /Number\(b\.chosen_level2_id\)/.test(telegramChooseSrc),
  'Telegram: แจ้งเตือนขั้นถัดไปถึงคนที่ถูกเลือก');
check(/leaveApproverIdsForRequest\(r, next\)/.test(opsChooseSrc) &&
  /leaveLevelsForRequest\(r\)/.test(opsChooseSrc),
  'ป้าย /my-pending นับตามสายของคำขอ + ผู้อนุมัติที่ถูกเลือก');

const leaveReviewChooseSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveReview.vue'), 'utf8');
check(/id="lv-level2-approver"/.test(leaveReviewChooseSrc) &&
  /\/leave\/approver-candidates\?scope=/.test(leaveReviewChooseSrc) &&
  /body\.chosen_level2_id = Number\(chosenApproverId\.value\)/.test(leaveReviewChooseSrc),
  'หน้าตรวจสอบคำขอลา: มีส่วน "เลือกผู้อนุมัติขั้นต้น" (#lv-level2-approver) ส่ง chosen_level2_id');
check(/!skipLevel2\.value && approvers\.value\.length && !chosenApproverId\.value/.test(leaveReviewChooseSrc),
  'หน้าตรวจสอบคำขอลา: ต้องเลือกผู้อนุมัติขั้นต้นก่อนยืนยัน (เมื่อมีรายชื่อ)');

const leaveApproveChooseSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveApproveNote.vue'), 'utf8');
check(/id="lv-final-approver"/.test(leaveApproveChooseSrc) &&
  /\/leave\/approver-candidates\?scope=/.test(leaveApproveChooseSrc) &&
  /chosen_level3_id: Number\(finalApproverId\.value\) \|\| 0/.test(leaveApproveChooseSrc),
  'หน้าอนุมัติขั้นต้น: มีส่วน "เลือกผู้อนุมัติ" (#lv-final-approver) ส่ง chosen_level3_id');
check(/finalApprovers\.value\.length && !finalApproverId\.value/.test(leaveApproveChooseSrc),
  'หน้าอนุมัติขั้นต้น: ต้องเลือกผู้อนุมัติก่อนยืนยัน (เมื่อมีรายชื่อ)');
check(!/position: position\.value/.test(leaveApproveChooseSrc) &&
  !/id="lv-level1-position"/.test(leaveApproveChooseSrc),
  'หน้าอนุมัติขั้นต้น: ไม่มีตัวเลือกตำแหน่งแล้ว');

const leavePageChooseSrc = readFileSync(join(ROOT, 'src', 'pages', 'LeavePage.vue'), 'utf8');
check(/<LeaveReview[\s\S]{0,200}?:scope="current === 'general-school' \? 'school' : 'office'"/.test(leavePageChooseSrc),
  'LeavePage: ส่ง scope ให้หน้าตรวจสอบตามแท็บ (office/school)');
check(/if \(chosenLevel3Id\) body\.chosen_level3_id = chosenLevel3Id/.test(leavePageChooseSrc) &&
  /if \(Number\(chosenApproverId\.value\)\)/.test(leaveReviewChooseSrc),
  'LeavePage: ส่ง chosen_level3_id ไปกับ PUT /leaves/:id/approve');
check(/hasChosenApprover\(r, lvl\)/.test(leavePageChooseSrc) &&
  /isChosenApprover\(r, lvl\)/.test(leavePageChooseSrc) &&
  /Number\(r\.chosen_level2_id\) === Number\(Auth\.user\.id\)/.test(leavePageChooseSrc),
  'LeavePage: ปุ่มอนุมัติ/ตัวกรองรายการเป็นของคนที่ถูกเลือกเท่านั้น');

/* ── [75] หน้า ✎ แก้ไขเวลาลงเวลา: สถานที่ทำงาน + หมายเหตุ (ผู้ใช้สั่ง 18 ธ.ค. 2569) ── */
console.log('\n[75] หน้า ✎ แก้ไขเวลาลงเวลา: เพิ่มส่วนสถานที่ทำงาน + หมายเหตุ');

const clockEditSrc = readFileSync(join(ROOT, 'src', 'pages', 'ClockPage.vue'), 'utf8');
check(/id="tt-site"/.test(clockEditSrc) && /id="tt-site-list"/.test(clockEditSrc) &&
  /list="tt-site-list"/.test(clockEditSrc) && /workSiteLabel\(r\)/.test(clockEditSrc),
  'ClockPage: หน้าต่างแก้ไขเวลามีช่อง "สถานที่ทำงาน" (#tt-site) พร้อมตัวเลือกสถานที่');
check(/id="tt-note"/.test(clockEditSrc) && /v-model="editNote"/.test(clockEditSrc) &&
  /rows="3"/.test(clockEditSrc),
  'ClockPage: หน้าต่างแก้ไขเวลามีช่อง "หมายเหตุ" (#tt-note)');
check(/work_site: editSite\.value\.trim\(\) \|\| null/.test(clockEditSrc) &&
  /note: editNote\.value\.trim\(\)/.test(clockEditSrc),
  'ClockPage: ส่ง work_site + note ไปกับ PUT /time/:id');
{
  const siteAt = clockEditSrc.indexOf('id="tt-site"');
  const noteAt = clockEditSrc.indexOf('id="tt-note"');
  const editModalAt = clockEditSrc.indexOf('title="✎ แก้ไขเวลาลงเวลา"');
  check(editModalAt > -1 && siteAt > editModalAt && noteAt > editModalAt,
    'ClockPage: ช่องสถานที่ทำงาน + หมายเหตุอยู่ในหน้าต่าง ✎ แก้ไขเวลาลงเวลา');
}

const opsEditSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'ops.js'), 'utf8');
check(/const \{ clock_in, clock_out, work_site, note \} = req\.body \|\| \{\}/.test(opsEditSrc) &&
  /SET clock_in = \?, clock_out = \?, work_site = \?, note = \? WHERE id = \?/.test(opsEditSrc),
  'เซิร์ฟเวอร์: PUT /time/:id บันทึก work_site + note (ไม่ส่ง = คงค่าเดิม)');
check(/const manual = String\(row\.work_site \|\| ''\)\.trim\(\);[\s\S]{0,120}?work_site: manual \|\| siteNameFromSrc\(row\.clock_in_src\)/.test(opsEditSrc),
  'เซิร์ฟเวอร์: withWorkSite ใช้ค่าที่แก้ก่อน แล้ว fallback ชื่อจากพิกัด GPS เดิม');
check(/t\.work_site, t\.note/.test(opsEditSrc),
  'เซิร์ฟเวอร์: รายงาน /time/report ดึง work_site + note มาด้วย');

const dbClockEditSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
check(/time_records'[\s\S]{0,900}?work_site/.test(dbClockEditSrc) && /'time_records', 'work_site'/.test(dbClockEditSrc),
  'ฐานข้อมูล: time_records มีคอลัมน์ work_site + migration');

const clockGeoSrc = readFileSync(join(ROOT, 'src', 'lib', 'clock-geo.js'), 'utf8');
check(/export const WORK_SITE_NAMES/.test(clockGeoSrc) && /WORK_SITE_NAMES\.find/.test(clockGeoSrc),
  'clock-geo.js: ตัวเลือกชื่อสถานที่ทำงานใช้ชุดเดียวกับ workSiteLabel()');

/* ── [76] ตรวจสอบคำขอลาพักผ่อน: ข้ามผู้อนุมัติขั้นต้น + เอาตัวเลือกตำแหน่งในหน้าอนุมัติขั้นต้นออก (ผู้ใช้สั่ง 18 ธ.ค. 2569) ── */
console.log('\n[76] ตรวจสอบคำขอลาพักผ่อน: ข้ามผู้อนุมัติขั้นต้น → ส่งถึงผู้อนุมัติทันที + เอาตัวเลือกตำแหน่งออกจากอนุมัติขั้นต้น');

const reqSkipSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8');
const approvalsSkipSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'approvals.js'), 'utf8');
const dbSkipSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
check((dbSkipSrc.match(/skip_level2/g) || []).length >= 2 &&
  /'leave_requests', 'skip_level2', 'skip_level2 INT NOT NULL DEFAULT 0'/.test(dbSkipSrc),
  'ฐานข้อมูล: leave_requests มีคอลัมน์ skip_level2 + migration');
check(/if \(Number\(row\.skip_level2\)\) levels = levels\.filter\(\(lv\) => Number\(lv\) !== 2\)/.test(approvalsSkipSrc) &&
  /if \(row && lv === 2 && Number\(row\.skip_level2\)\) return \[\]/.test(approvalsSkipSrc),
  'approvals: skip_level2 ตัดขั้น 2 ออกจากสายและไม่มีผู้อนุมัติขั้น 2');
check(/const skipLevel2 = b\.skip_level2 === true/.test(reqSkipSrc) &&
  !/row\.leave_type !== 'ลาพักผ่อน'/.test(reqSkipSrc) &&
  /UPDATE leave_requests SET skip_level2 = 1, chosen_level2_id = NULL, chosen_level3_id = \?/.test(reqSkipSrc) &&
  /leaveApproverCandidates\(scope, 3\)/.test(reqSkipSrc),
  'เซิร์ฟเวอร์: PUT /leaves/:id/review รับ skip_level2 + chosen_level3_id ได้ทุกประเภทการลา (แก้ 28 ธ.ค. 2569)');
check(/skip_level2: Number\(row\.skip_level2\) \|\| 0/.test(reqSkipSrc),
  'เซิร์ฟเวอร์: คืน skip_level2 ใน row ของ review/approve');

check(/id="lv-skip-level2"/.test(leaveReviewChooseSrc) &&
  /ข้ามผู้อนุมัติขั้นต้น/.test(leaveReviewChooseSrc) &&
  !/<div v-if="isVacation" class="form-group full">\s*<label[^>]*>\s*<input\s+id="lv-skip-level2"/.test(leaveReviewChooseSrc),
  'หน้าตรวจสอบคำขอลา: มีส่วน "ข้ามผู้อนุมัติขั้นต้น" (#lv-skip-level2) สำหรับทุกประเภทการลา (แก้ 28 ธ.ค. 2569)');
check(/skipLevel2\.value \? 'เลือกผู้อนุมัติ' : 'เลือกผู้อนุมัติขั้นต้น'/.test(leaveReviewChooseSrc) &&
  /skipLevel2\.value \? 3 : 2/.test(leaveReviewChooseSrc),
  'หน้าตรวจสอบคำขอลาพักผ่อน: ติ๊กแล้วเปลี่ยนหัวข้อเป็น "เลือกผู้อนุมัติ" และดึงรายชื่อคอลัมน์ ❸');
check(/body\.skip_level2 = true;[\s\S]{0,120}?body\.chosen_level3_id = Number\(chosenApproverId\.value\)/.test(leaveReviewChooseSrc) &&
  /watch\(skipLevel2, \(\) => \{[\s\S]{0,120}?loadApprovers\(\);/.test(leaveReviewChooseSrc),
  'หน้าตรวจสอบคำขอลาพักผ่อน: ส่ง skip_level2 + chosen_level3_id และโหลดรายชื่อใหม่เมื่อเปลี่ยนติ๊ก');
const leaveApproveClean = leaveApproveChooseSrc
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/^\s*\/\/.*$/gm, '');
check(!/กรุณาเลือกตำแหน่งที่จะอนุมัติ\/อนุญาต/.test(leaveApproveClean) &&
  !/id="lv-level1-position"/.test(leaveApproveClean) &&
  !/position: position\.value/.test(leaveApproveClean),
  'หน้าอนุมัติขั้นต้น: ไม่มีส่วน "กรุณาเลือกตำแหน่งที่จะอนุมัติ/อนุญาต" แล้ว');

/* ── [77] ความปลอดภัย: security headers/CSP, rate limit, backup/rollback, ตรวจไฟล์ (ผู้ใช้สั่ง 21 ธ.ค. 2569) ── */
console.log('\n[77] ความปลอดภัย: CSP/headers, same-origin, rate limit, backup/rollback, security-check');

const secLibSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'security.js'), 'utf8');
check(/Content-Security-Policy/.test(secLibSrc) && /frame-ancestors 'none'/.test(secLibSrc) &&
  /script-src 'self'/.test(secLibSrc) && /tile\.openstreetmap\.org/.test(secLibSrc) &&
  /router\.project-osrm\.org/.test(secLibSrc),
  'security.js: CSP เข้มงวด (script เฉพาะตัวเอง) + อนุญาตแผนที่ OSM/OSRM');
check(/function sameOriginGuard/.test(secLibSrc) && /function uploadSafetyHeaders/.test(secLibSrc) &&
  /function loginBlocked/.test(secLibSrc) && /function cookieSecure/.test(secLibSrc) &&
  /function createWindowLimiter/.test(secLibSrc),
  'security.js: มี same-origin guard, uploads header, login rate limit, secure cookie');

const secServerSrc = readFileSync(join(ROOT, '..', 'backend', 'server.js'), 'utf8');
check(/app\.disable\('x-powered-by'\)/.test(secServerSrc) &&
  /app\.use\(security\.securityHeaders\)/.test(secServerSrc) &&
  /app\.use\(security\.sameOriginGuard\)/.test(secServerSrc) &&
  /app\.use\('\/uploads', security\.uploadSafetyHeaders\)/.test(secServerSrc) &&
  /app\.set\('trust proxy', 'loopback'\)/.test(secServerSrc),
  'server.js: ติด middleware ครบ (headers / same-origin / uploads) และปิด x-powered-by');

const secAuthSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'auth.js'), 'utf8');
check(/security\.registerLimiter/.test(secAuthSrc) && /security\.loginBlocked/.test(secAuthSrc) &&
  /security\.recordLoginFailure/.test(secAuthSrc) && /secure: security\.cookieSecure\(req\)/.test(secAuthSrc) &&
  /DELETE FROM sessions WHERE user_id = \? AND token <> \?/.test(secAuthSrc),
  'auth.js: rate limit ล็อกอิน/สมัคร, secure cookie, ล้างเซสชันอื่นเมื่อเปลี่ยนรหัสผ่าน');

const certPopupSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsCertA4Modal.vue'), 'utf8');
const docFormPopupSrc = readFileSync(join(ROOT, 'src', 'lib', 'documents-form.js'), 'utf8');
check(!/onclick="/.test(certPopupSrc) && /addEventListener\('click'/.test(certPopupSrc) &&
  !/onload="/.test(docFormPopupSrc) && /printWhenImageReady/.test(docFormPopupSrc) &&
  /addEventListener\('load'/.test(docFormPopupSrc),
  'ป๊อปอัปพิมพ์เอกสาร: ไม่มี inline event handler (เลี่ยง CSP) ใช้ addEventListener');

const schoolsPopupSrc = readFileSync(join(ROOT, 'src', 'pages', 'SchoolsPage.vue'), 'utf8');
check(!/onclick="/.test(schoolsPopupSrc) &&
  /target="_blank" rel="noopener noreferrer" title="คลิกเพื่อดูรูปเต็ม"/.test(schoolsPopupSrc),
  'ป๊อปอัปแผนที่โรงเรียน: ลิงก์ดูรูปความเสียหายใช้ <a target=_blank> ไม่มี inline onclick');

const secDeploySrc = readFileSync(join(ROOT, '..', 'scripts', 'deploy-remote.sh'), 'utf8');
check(/scripts\/backup\.sh" --label pre-deploy/.test(secDeploySrc) &&
  secDeploySrc.indexOf('backup.sh" --label pre-deploy') < secDeploySrc.indexOf('node db.js --init'),
  'deploy-remote.sh: สำรองข้อมูลอัตโนมัติก่อน node db.js --init');
check(!/wp-config\.php|\.p2-cands|\.mariadb_history|DB_PASSWORD/.test(secDeploySrc),
  'deploy-remote.sh: ไม่ค้นหารหัสฐานข้อมูลจากเว็บ/ประวัติคำสั่งอื่นในโฮสต์แล้ว');
check(!/REPORT="\$WEB_DIR\//.test(secDeploySrc) &&
  /REPORT="\$\{P2_DEPLOY_REPORT:-\$BACKUP_ROOT\/deploy-report\.txt\}"/.test(secDeploySrc) &&
  /p2deploy-report\.txt/.test(secDeploySrc),
  'deploy-remote.sh: ย้ายรายงาน deploy ออกจาก public_html + ลบไฟล์รายงานเก่า');
check(/P2-SMART security headers/.test(secDeploySrc) &&
  /Header always set Content-Security-Policy/.test(secDeploySrc) &&
  /deploy-manifest\.sha256/.test(secDeploySrc) &&
  /security-check\.sh/.test(secDeploySrc) &&
  /rsync -a --delete/.test(secDeploySrc),
  'deploy-remote.sh: เพิ่ม CSP ใน .htaccess + manifest + security-check + ซิงค์เว็บแบบ exact');

const backupSrc = readFileSync(join(ROOT, '..', 'scripts', 'backup.sh'), 'utf8');
const rollbackSrc = readFileSync(join(ROOT, '..', 'scripts', 'rollback.sh'), 'utf8');
const secCheckSrc = readFileSync(join(ROOT, '..', 'scripts', 'security-check.sh'), 'utf8');
check(/db\.sql\.gz/.test(backupSrc) && /uploads\.tar\.gz/.test(backupSrc) &&
  /public_html\.tar\.gz/.test(backupSrc) && /SHA256SUMS/.test(backupSrc) &&
  /P2_BACKUP_OFFSITE_CMD/.test(backupSrc),
  'scripts/backup.sh: สำรอง DB + uploads + public_html + .env + SHA256SUMS + offsite hook');
check(/--snapshot/.test(rollbackSrc) && /--latest/.test(rollbackSrc) &&
  /--data-only/.test(rollbackSrc) && /--code-only/.test(rollbackSrc) &&
  /restore_data/.test(rollbackSrc) && /restore_code/.test(rollbackSrc) &&
  /pre-rollback/.test(rollbackSrc),
  'scripts/rollback.sh: rollback ได้ทั้งข้อมูล/โค้ด พร้อมสำรองสถานะก่อนย้อนกลับ');
check(/git -C "\$APP_DIR" status --porcelain/.test(secCheckSrc) &&
  /deploy-manifest\.sha256/.test(secCheckSrc) && /Content-Security-Policy/.test(secCheckSrc) &&
  /p2deploy-report\.txt/.test(secCheckSrc) && /uploads/.test(secCheckSrc),
  'scripts/security-check.sh: ตรวจ git/manifest/ไฟล์แปลกปลอม/.htaccess/uploads/HTTP headers');

const secVerifySrc = readFileSync(join(ROOT, '..', 'backend', 'scripts', 'verify.js'), 'utf8');
check(/test-security-hardening/.test(secVerifySrc) &&
  existsSync(join(ROOT, '..', 'backend', 'scripts', 'test-security-hardening.js')),
  'มีเทสต์ test-security-hardening ใน npm run verify');

const deployWfSrc = readFileSync(join(ROOT, '..', '.github', 'workflows', 'deploy.yml'), 'utf8');
check(/\.prev-deploy-sha/.test(deployWfSrc) && /git rev-parse HEAD/.test(deployWfSrc),
  'workflow deploy: บันทึก commit ก่อนหน้าไว้ให้ backup เก็บโค้ดเวอร์ชันเดิม');

/* ── [78] หน้าผู้ดูแลระบบ: ปุ่มความปลอดภัย & สำรองข้อมูล (ผู้ใช้สั่ง 21 ธ.ค. 2569) ── */
console.log('\n[78] หน้าผู้ดูแลระบบ: แท็บความปลอดภัย & สำรองข้อมูล (ปุ่มสำรอง/ตรวจ/ย้อนกลับ/ล้างเซสชัน)');

const staffSecSrc = readFileSync(join(ROOT, 'src', 'pages', 'StaffPage.vue'), 'utf8');
check(/key: 'security', label: '🛡️ ความปลอดภัย & สำรองข้อมูล'/.test(staffSecSrc) &&
  /import SecurityAdminPanel from '\.\.\/components\/ui\/SecurityAdminPanel\.vue'/.test(staffSecSrc) &&
  /<SecurityAdminPanel v-else-if="tab === 'security'" \/>/.test(staffSecSrc),
  'StaffPage: มีแท็บ "ความปลอดภัย & สำรองข้อมูล" และแสดง SecurityAdminPanel');

const secPanelSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'SecurityAdminPanel.vue'), 'utf8');
check(/id="sec-backup-btn"/.test(secPanelSrc) && /api\.post\('\/maintenance\/backup'/.test(secPanelSrc) &&
  /id="sec-check-offline"/.test(secPanelSrc) && /id="sec-check-online"/.test(secPanelSrc) &&
  /api\.post\('\/maintenance\/security-check', \{ online: !!online \}\)/.test(secPanelSrc),
  'SecurityAdminPanel: ปุ่มสำรองข้อมูล + ตรวจไฟล์ + ตรวจเว็บจริง เรียก API ถูกต้อง');
check(/id="sec-rollback-snapshot"/.test(secPanelSrc) && /id="sec-rollback-mode"/.test(secPanelSrc) &&
  /id="sec-rollback-env"/.test(secPanelSrc) && /id="sec-rollback-confirm"/.test(secPanelSrc) &&
  /id="sec-rollback-btn"/.test(secPanelSrc) &&
  /confirm: 'ROLLBACK'/.test(secPanelSrc) && /:disabled="!canRollback"/.test(secPanelSrc),
  'SecurityAdminPanel: rollback เลือกชุด/โหมด/ยืนยันก่อนกด (ปุ่มปิดจนกว่าจะยืนยัน)');
check(/id="sec-clear-sessions"/.test(secPanelSrc) &&
  /api\.post\('\/maintenance\/clear-sessions'/.test(secPanelSrc) &&
  /id="sec-output"/.test(secPanelSrc) && /id="sec-backups-table"/.test(secPanelSrc),
  'SecurityAdminPanel: ปุ่มออกจากระบบทุกเครื่องอื่น + แสดง log ผลลัพธ์ + ตาราง backup');
check(/ขั้นตอน/.test(secPanelSrc) && /สำรองข้อมูลทันที/.test(secPanelSrc) &&
  /ย้อนกลับระบบ/.test(secPanelSrc) && /ออกจากระบบทุกเครื่องอื่น/.test(secPanelSrc),
  'SecurityAdminPanel: มีคำบรรยายขั้นตอนการใช้งานในหน้า');

const maintLibSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'maintenance.js'), 'utf8');
const adminSecSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
check(/function listBackups/.test(maintLibSrc) && /function runScript/.test(maintLibSrc) &&
  /const allowed = \['backup\.sh', 'rollback\.sh', 'security-check\.sh', 'incident-scan\.sh'\]/.test(maintLibSrc) &&
  /P2_MAINTENANCE_DRY_RUN/.test(maintLibSrc) && /function schedulePm2Restart/.test(maintLibSrc),
  'maintenance.js: อ่านรายการ backup + รันสคริปต์แบบไม่ผ่าน shell + allowlist + dry-run + restart pm2');
check(/router\.get\('\/maintenance\/status', auth\.requireAdmin/.test(adminSecSrc) &&
  /router\.post\('\/maintenance\/backup', auth\.requireAdmin/.test(adminSecSrc) &&
  /router\.post\('\/maintenance\/security-check', auth\.requireAdmin/.test(adminSecSrc) &&
  /router\.post\('\/maintenance\/rollback', auth\.requireAdmin/.test(adminSecSrc) &&
  /router\.post\('\/maintenance\/clear-sessions', auth\.requireAdmin/.test(adminSecSrc),
  'admin.js: endpoint /maintenance/* ทั้งหมดเป็น admin เท่านั้น');
check(/maintenance\.isValidSnapshotName\(snapshot\)/.test(adminSecSrc) &&
  /String\(b\.confirm \|\| ''\) !== 'ROLLBACK'/.test(adminSecSrc) &&
  /'--no-restart'/.test(adminSecSrc) && /maintenance\.schedulePm2Restart\(2500\)/.test(adminSecSrc),
  'admin.js: rollback ตรวจชื่อ snapshot + confirm ROLLBACK + ใช้ --no-restart + schedule restart');
check(/P2_MAINTENANCE_DRY_RUN: '1'/.test(secVerifySrc) &&
  existsSync(join(ROOT, '..', 'backend', 'scripts', 'test-maintenance-api.js')) &&
  /test-maintenance-api/.test(secVerifySrc),
  'มีเทสต์ test-maintenance-api (dry-run) ใน npm run verify');

const rollbackNoRestartSrc = readFileSync(join(ROOT, '..', 'scripts', 'rollback.sh'), 'utf8');
check(/--no-restart/.test(rollbackNoRestartSrc) && /NO_RESTART/.test(rollbackNoRestartSrc),
  'rollback.sh: รองรับ --no-restart สำหรับเรียกจากหน้าเว็บ admin');

/* ── [79] แก้ deploy ที่ล้มเหลว + CSP ฝั่ง HTML (ผู้ใช้สั่ง 21 ธ.ค. 2569) ── */
console.log('\n[79] Deploy ปลอดภัยขึ้น: .env 600 เสมอ, reset ตรง origin/main, CSP ใน index/sign-editor');

const deployFixSrc = readFileSync(join(ROOT, '..', 'scripts', 'deploy-remote.sh'), 'utf8');
check(/if \[ -f "\$ENV_FILE" \]; then\s*\n\s*chmod 600 "\$ENV_FILE"/.test(deployFixSrc),
  'deploy-remote.sh: บังคับ chmod 600 backend/.env ทุกครั้ง (แม้ไฟล์เดิมจะ 644)');
const deployFixWf = readFileSync(join(ROOT, '..', '.github', 'workflows', 'deploy.yml'), 'utf8');
check(/git fetch origin main/.test(deployFixWf) && /git reset --hard FETCH_HEAD/.test(deployFixWf) &&
  /git update-ref refs\/remotes\/origin\/main FETCH_HEAD/.test(deployFixWf) && !/git pull origin main/.test(deployFixWf),
  'workflow deploy: fetch + reset --hard FETCH_HEAD + อัปเดต origin/main (HEAD ตรง remote เสมอ)');
const secCheckFixSrc = readFileSync(join(ROOT, '..', 'scripts', 'security-check.sh'), 'utf8');
check(/php_value\/php_flag/.test(secCheckFixSrc) && /uploads \(ระบบบังคับดาวน์โหลดอยู่แล้ว/.test(secCheckFixSrc),
  'security-check.sh: php_value/ไฟล์ใน uploads เป็นคำเตือน ไม่ทำให้ deploy ล้มทั้งที่ระบบบังคับดาวน์โหลดแล้ว');

const idxHtmlSrc = readFileSync(join(ROOT, 'public', '..', 'index.html'), 'utf8');
const signHtmlSrc = readFileSync(join(ROOT, 'sign-editor.html'), 'utf8');
check(/http-equiv="Content-Security-Policy"/.test(idxHtmlSrc) &&
  /script-src 'self'/.test(idxHtmlSrc) && /frame-ancestors/.test(idxHtmlSrc) === false &&
  /name="referrer" content="strict-origin-when-cross-origin"/.test(idxHtmlSrc),
  'frontend/index.html: มี meta CSP + referrer (กันสคริปต์ฝังแม้ nginx เสิร์ฟ static เอง)');
check(/http-equiv="Content-Security-Policy"/.test(signHtmlSrc) && /script-src 'self'/.test(signHtmlSrc),
  'frontend/sign-editor.html: มี meta CSP');

/* ── [80] ปุ่มลบชุดสำรองข้อมูลในหน้า admin (ผู้ใช้สั่ง 21 ธ.ค. 2569) ── */
console.log('\n[80] ปุ่มลบชุดสำรองข้อมูล + กล่องยืนยันก่อนลบ + API ลบอย่างปลอดภัย');

check(/:id="'sec-del-' \+ b\.name"/.test(secPanelSrc) &&
  /class="btn btn-xs btn-outline danger-btn sec-del-backup"/.test(secPanelSrc) &&
  /@click="removeBackup\(b\)"/.test(secPanelSrc) && /🗑 ลบ/.test(secPanelSrc),
  'SecurityAdminPanel: ตารางชุดสำรองมีปุ่ม "🗑 ลบ" ต่อชุด (class sec-del-backup)');
check(/async function removeBackup\(b\)/.test(secPanelSrc) &&
  /UI\.confirm\([\s\S]{0,500}?ยืนยันการลบชุดสำรองข้อมูลนี้หรือไม่/.test(secPanelSrc) &&
  /เมื่อตกลง ไฟล์สำรองทั้งหมดในชุดนี้จะถูกลบออกจากเซิร์ฟเวอร์ทันที/.test(secPanelSrc) &&
  /api\.del\('\/maintenance\/backups\/' \+ encodeURIComponent\(b\.name\)\)/.test(secPanelSrc),
  'SecurityAdminPanel: กดลบ → มีข้อความเตือนยืนยัน → เรียก DELETE /maintenance/backups/:name');
check(/totalBackupBytes/.test(secPanelSrc) && /รวม \{\{ fmtBytes\(totalBackupBytes\) \}\}/.test(secPanelSrc),
  'SecurityAdminPanel: แสดงพื้นที่รวมของชุดสำรองทั้งหมด');

const adminDelBackupSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
check(/router\.delete\('\/maintenance\/backups\/:name', auth\.requireAdmin/.test(adminDelBackupSrc) &&
  /maintenance\.isValidSnapshotName\(name\) \|\| name === 'latest'/.test(adminDelBackupSrc) &&
  /maintenance\.deleteBackup\(name\)/.test(adminDelBackupSrc) &&
  /maintenanceLock\('ลบชุดสำรอง', res\)/.test(adminDelBackupSrc),
  'admin.js: DELETE /maintenance/backups/:name (admin เท่านั้น, กัน latest, มี lock)');
const maintDelSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'maintenance.js'), 'utf8');
check(/function deleteBackup\(name, root\)/.test(maintDelSrc) &&
  /lstatSync\(target\)/.test(maintDelSrc) && /isSymbolicLink\(\) \|\| !st\.isDirectory\(\)/.test(maintDelSrc) &&
  /fs\.rmSync\(target, \{ recursive: true, force: false \}\)/.test(maintDelSrc) &&
  /symlinkSync\(remaining\[0\]\.name, latestPath, 'dir'\)/.test(maintDelSrc),
  'maintenance.js: deleteBackup ลบโฟลเดอร์จริง กัน symlink/path traversal และอัปเดต latest');

/* ── [81] ปุ่มสำรองข้อมูลทันที: แจ้งเตือนยืนยันพร้อมชื่อไฟล์ก่อนสำรอง (ผู้ใช้สั่ง 21 ธ.ค. 2569) ── */
console.log('\n[81] ปุ่มสำรองข้อมูลทันที: หน้าต่างยืนยัน + รายชื่อไฟล์ที่จะสำรอง');

check(/function backupFolderPreview\(\)/.test(secPanelSrc) &&
  /return stamp \+ '-manual-ui'/.test(secPanelSrc) &&
  /function backupFilesPreview\(\)/.test(secPanelSrc),
  'SecurityAdminPanel: มีตัวสร้างชื่อชุดสำรองและรายชื่อไฟล์ที่จะสำรอง');
check(/db\.sql\.gz/.test(secPanelSrc) && /uploads\.tar\.gz/.test(secPanelSrc) &&
  /public_html\.tar\.gz/.test(secPanelSrc) && /backend\.env/.test(secPanelSrc) &&
  /meta\.env/.test(secPanelSrc) && /SHA256SUMS/.test(secPanelSrc) &&
  /code-<commit>\.tar\.gz/.test(secPanelSrc),
  'SecurityAdminPanel: รายชื่อไฟล์ครบ (db/uploads/public_html/.env/meta/SHA256SUMS/code)');
check(/const ok = await UI\.confirm\([\s\S]{0,700}?ยืนยันการสำรองข้อมูลหรือไม่\?[\s\S]{0,900}?ไฟล์ที่จะสำรองข้อมูล:[\s\S]{0,700}?okText: '💾 ยืนยันสำรองข้อมูล'[\s\S]{0,200}?if \(!ok\) return;[\s\S]{0,300}?api\.post\('\/maintenance\/backup'/.test(secPanelSrc),
  'SecurityAdminPanel: กดสำรองข้อมูล → มีกล่องยืนยันพร้อมชื่อไฟล์ → ตกลงจึงเรียก API สำรองข้อมูล');

/* ── [82] ตรวจเหตุฉุกเฉิน (Incident Scan) + Telegram + CODEOWNERS/environment (ผู้ใช้สั่ง 21 ธ.ค. 2569) ── */
console.log('\n[82] ตรวจเหตุฉุกเฉิน (ไฟล์/โปรเซส/เครือข่าย/cron/startup/DB) + แจ้งเตือน Telegram + CODEOWNERS');

const incidentScanSrc = readFileSync(join(ROOT, '..', 'scripts', 'incident-scan.sh'), 'utf8');
check(/set -uo pipefail/.test(incidentScanSrc) &&
  /git -C "\$APP_DIR" status --porcelain/.test(incidentScanSrc) &&
  /NODE_OPTIONS\|LD_PRELOAD/.test(incidentScanSrc) &&
  /public_html/.test(incidentScanSrc) && /uploads/.test(incidentScanSrc) &&
  /scripts\/ มีเฉพาะสคริปต์ที่รู้จัก/.test(incidentScanSrc),
  'incident-scan.sh: ตรวจ git/.env (NODE_OPTIONS/LD_PRELOAD)/public_html/uploads/scripts');
check(/pm2 jlist/.test(incidentScanSrc) && /pm2 process ph2-api ชี้ไปไฟล์อื่น/.test(incidentScanSrc) &&
  /ps -u "\$MYUSER"/.test(incidentScanSrc) && /ss -ltnp/.test(incidentScanSrc) &&
  /ss -tunp/.test(incidentScanSrc) && /\/proc\/\$NODE_PID\/environ/.test(incidentScanSrc),
  'incident-scan.sh: ตรวจ pm2 ว่าชี้ไฟล์ถูกต้อง + process ต้องสงสัย + พอร์ต/การเชื่อมต่อ + env ของ Node');
check(/crontab -l/.test(incidentScanSrc) && /\.bashrc/.test(incidentScanSrc) &&
  /authorized_keys/.test(incidentScanSrc) && /dump\.pm2/.test(incidentScanSrc) &&
  /~\/\.ssh\/rc/.test(incidentScanSrc),
  'incident-scan.sh: ตรวจ crontab/startup shell/authorized_keys/pm2 dump/~/.ssh/rc');
check(/incident-db-check\.js/.test(incidentScanSrc) &&
  /สรุปผลตรวจเหตุฉุกเฉิน: ผ่าน \$PASS · แจ้งเตือน \$WARN · ผิดปกติ \$FAIL/.test(incidentScanSrc) &&
  /\[ "\$FAIL" -eq 0 \]/.test(incidentScanSrc),
  'incident-scan.sh: เรียก incident-db-check.js + สรุปผลและ exit 1 เมื่อผิดปกติ');

const incidentDbSrc = readFileSync(join(ROOT, '..', 'backend', 'scripts', 'incident-db-check.js'), 'utf8');
check(/FROM users WHERE role = 'admin'/.test(incidentDbSrc) && /SHOW TRIGGERS/.test(incidentDbSrc) &&
  /SHOW EVENTS/.test(incidentDbSrc) && /COUNT\(\*\) AS c FROM sessions/.test(incidentDbSrc) &&
  /const recent =/.test(incidentDbSrc),
  'incident-db-check.js: ตรวจ admin (รวมที่สร้างใหม่ 7 วัน)/session/trigger/event (อ่านอย่างเดียว)');

check(/const allowed = \['backup\.sh', 'rollback\.sh', 'security-check\.sh', 'incident-scan\.sh'\]/.test(maintLibSrc) &&
  /incidentScan: scriptAvailable\('incident-scan\.sh'\)/.test(maintLibSrc) &&
  /function writeIncidentReport/.test(maintLibSrc) && /function readIncidentReport/.test(maintLibSrc),
  'maintenance.js: allowlist incident-scan.sh + สถานะ script + บันทึก/อ่านผลตรวจเหตุฉุกเฉิน');
check(/router\.post\('\/maintenance\/incident-scan', auth\.requireAdmin/.test(adminSecSrc) &&
  /maintenanceLock\('ตรวจเหตุฉุกเฉิน', res\)/.test(adminSecSrc) &&
  /maintenance\.runScript\('incident-scan\.sh'/.test(adminSecSrc) &&
  /maintenance\.writeIncidentReport/.test(adminSecSrc) &&
  /telegram\.notifyIncidentScan\(result\)/.test(adminSecSrc),
  'admin.js: POST /maintenance/incident-scan (admin เท่านั้น, มี lock, บันทึกผล + แจ้ง Telegram เมื่อผิดปกติ)');

const telegramSrc82 = readFileSync(join(ROOT, '..', 'backend', 'lib', 'telegram.js'), 'utf8');
check(/async function notifyAdmins\(text\)/.test(telegramSrc82) && /function incidentScanAlertText\(result\)/.test(telegramSrc82) &&
  /async function notifyIncidentScan\(result\)/.test(telegramSrc82) && /notifyAdmins, incidentScanAlertText, notifyIncidentScan/.test(telegramSrc82) &&
  /if \(telegramDisabled\(\)\) return 0;/.test(telegramSrc82),
  'telegram.js: notifyAdmins/incidentScanAlertText/notifyIncidentScan + เคารพ TELEGRAM_DISABLED');

check(/id="sec-incident-scan"/.test(secPanelSrc) && /@click="runIncidentScan"/.test(secPanelSrc) &&
  /api\.post\('\/maintenance\/incident-scan'/.test(secPanelSrc) &&
  /status\.scripts\.incidentScan/.test(secPanelSrc) &&
  /ตรวจเหตุฉุกเฉิน/.test(secPanelSrc) && /Telegram/.test(secPanelSrc) &&
  /status\.incidentReport/.test(secPanelSrc),
  'SecurityAdminPanel: ปุ่ม "🚨 ตรวจเหตุฉุกเฉิน" + คำอธิบาย + แสดงผลล่าสุด');

const vuePagesSrc82 = readFileSync(join(ROOT, 'scripts', 'verify-vue-pages.mjs'), 'utf8');
check(/'sec-incident-scan'/.test(vuePagesSrc82) && /ตรวจเหตุฉุกเฉิน/.test(vuePagesSrc82),
  'verify-vue-pages: ตรวจว่าหน้า admin มีปุ่ม sec-incident-scan');

const codeownersSrc82 = readFileSync(join(ROOT, '..', '.github', 'CODEOWNERS'), 'utf8');
const deployWfSrc82 = readFileSync(join(ROOT, '..', '.github', 'workflows', 'deploy.yml'), 'utf8');
check(/\* @Joey2343 @dan2k/.test(codeownersSrc82) && /\/scripts\/ @Joey2343 @dan2k/.test(codeownersSrc82) &&
  /\/backend\/ @Joey2343 @dan2k/.test(codeownersSrc82),
  'CODEOWNERS: scripts/backend/frontend/.github ต้องมี reviewer ตาม CODEOWNERS เดิม (@Joey2343 @dan2k)');
check(/environment: production/.test(deployWfSrc82),
  'deploy.yml: job Deploy to Server ใช้ environment production (ตั้ง Required reviewer ที่ GitHub เพื่อหยุดรอ admin อนุมัติ)');

/* ── [83] ทะเบียนหนังสือส่ง: ปุ่ม "▲ ส่งหนังสือไปสถานศึกษา" + ดึงข้อมูลรายการมาเติมอัตโนมัติ (ผู้ใช้สั่ง 22 ธ.ค. 2569) ── */
console.log('\n[83] ทะเบียนหนังสือส่ง: ปุ่มส่งหนังสือไปสถานศึกษา + prefill ข้อมูลจากรายการ');

const docsPageSendRegSrc = readFileSync(join(ROOT, 'src', 'pages', 'DocumentsPage.vue'), 'utf8');
const docsViewSendRegSrc = readFileSync(join(ROOT, 'src', 'views', 'DocumentsView.js'), 'utf8');
check(/v-if="currentType === 'outgoing_reg' && !r\.locked"/.test(docsPageSendRegSrc) &&
  /class="btn btn-xs btn-outline doc-send-from-reg-btn"/.test(docsPageSendRegSrc) &&
  /@click="sendFromRegistry\(r\)"/.test(docsPageSendRegSrc) &&
  /ส่งหนังสือไปสถานศึกษา/.test(docsPageSendRegSrc) &&
  /function sendFromRegistry\(r\)[\s\S]{0,160}?DocumentsView\.openSendFromRegistry\(r\)/.test(docsPageSendRegSrc),
  'DocumentsPage: แท็บ ▭ ทะเบียนหนังสือส่งมีปุ่ม "▲ ส่งหนังสือไปสถานศึกษา" ในคอลัมน์จัดการครบทุกแถว');
check(/async openSendFromRegistry\(row\)/.test(docsViewSendRegSrc) &&
  /loadDocAttachmentEntries\(row\)/.test(docsViewSendRegSrc) &&
  /await this\.openSendForm\(isSchool \? 'school_to_school' : 'office', \{[\s\S]{0,260}?doc_no: row\.doc_no \|\| ''[\s\S]{0,200}?date: row\.date \|\| ''[\s\S]{0,160}?title: row\.title \|\| ''[\s\S]{0,160}?body_text: row\.body_text \|\| ''[\s\S]{0,160}?note: row\.note \|\| ''[\s\S]{0,160}?priority: row\.priority \|\| 'normal'[\s\S]{0,120}?files,/.test(docsViewSendRegSrc),
  'openSendFromRegistry: เลือก senderType ตามฝั่งผู้ใช้ + ดึงไฟล์แนบ + ส่ง prefill ครบ (เลขที่/วันที่/เรื่อง/ข้อความ/หมายเหตุ/ระดับความสำคัญ/ไฟล์)');
check(/async function loadDocAttachmentEntries\(row\)/.test(docsViewSendRegSrc) &&
  /givenName: String\(names\[i\] \|\| ''\)\.trim\(\)/.test(docsViewSendRegSrc) &&
  /async openPostalFromRegistry\(row\)[\s\S]{0,420}?loadDocAttachmentEntries\(row\)/.test(docsViewSendRegSrc),
  'loadDocAttachmentEntries: คงชื่อไฟล์ที่ผู้ใช้ตั้งไว้ต่อไฟล์ และ openPostalFromRegistry ใช้ฟังก์ชันเดียวกัน');
check(/async openSendForm\(senderType, prefill\)/.test(docsViewSendRegSrc) &&
  /const pre = prefill \|\| \{\};/.test(docsViewSendRegSrc) &&
  /const prePriority = \['normal', 'urgent', 'very_urgent', 'most_urgent'\]/.test(docsViewSendRegSrc) &&
  /var isSelected = p\.value === prePriority;/.test(docsViewSendRegSrc) &&
  /send-priority-active/.test(docsViewSendRegSrc),
  'openSendForm: รับ prefill + ตั้งระดับความสำคัญเริ่มต้นจากรายการ (send-priority-active)');
check(/value: pre\.date \|\| UI\.today\(\)/.test(docsViewSendRegSrc) &&
  /sendDateEl\.value = pre\.date \? UI\.isoToBE\(pre\.date\) : UI\.isoToBE\(UI\.today\(\)\)/.test(docsViewSendRegSrc) &&
  /sendDocNoEl\.value = pre\.doc_no \? String\(pre\.doc_no\) : 'ที่ ศธ 04110\/'/.test(docsViewSendRegSrc) &&
  /if \(pre\.title\) \{ var sendTitleEl/.test(docsViewSendRegSrc) &&
  /if \(pre\.body_text\) \{ var sendContentEl/.test(docsViewSendRegSrc) &&
  /if \(pre\.note\) \{ var sendNoteEl/.test(docsViewSendRegSrc),
  'openSendForm: เติมวันที่/เลขที่หนังสือ/เรื่อง/ข้อความ/หมายเหตุจากรายการต้นทาง');
check(/function addSendFileRow\(val, givenName\)/.test(docsViewSendRegSrc) &&
  /if \(givenName\) nameInp\.value = String\(givenName\);/.test(docsViewSendRegSrc) &&
  /if \(pre\.files && pre\.files\.length\) \{[\s\S]{0,180}?fileListWrap\.innerHTML = '';[\s\S]{0,160}?pre\.files\.slice\(0, 7\)\.forEach/.test(docsViewSendRegSrc) &&
  /cnt >= 7/.test(docsViewSendRegSrc),
  'openSendForm: ดึงไฟล์แนบพร้อมชื่อไฟล์มาใส่ในช่องไฟล์แนบอัตโนมัติ (สูงสุด 7 ไฟล์ตาม backend)');

/* ── [84] admin แก้ไขคำขอลาได้ทุกขั้นตอนอนุมัติ (ผู้ใช้สั่ง 22 ธ.ค. 2569) ── */
console.log('\n[84] admin แก้ไขคำขอลา: เปลี่ยนผู้อนุมัติ/ตำแหน่ง/ปุ่มติ๊ก อนุญาต-ไม่อนุญาต โดยไม่กระทบการอนุมัติเดิม');

const leaveFormAdminSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveForm.vue'), 'utf8');
const leaveDocAdminSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveDoc.vue'), 'utf8');
const leavePageAdminSrc = readFileSync(join(ROOT, 'src', 'pages', 'LeavePage.vue'), 'utf8');
const reqLeaveAdminSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8');
const approvalsLeaveAdminSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'approvals.js'), 'utf8');
const dbLeaveAdminSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
const verifyLeaveAdminSrc = readFileSync(join(ROOT, '..', 'backend', 'scripts', 'verify.js'), 'utf8');

check(/const isAdminUser = computed\(\(\) => Auth\.isAdmin\(\)\)/.test(leaveFormAdminSrc) &&
  /import \{ approvePositionOptions \} from '\.\.\/\.\.\/lib\/approve-position\.js'/.test(leaveFormAdminSrc) &&
  /v-if="isEdit && isAdminUser"/.test(leaveFormAdminSrc) &&
  /การกำหนดผู้อนุมัติ \(แก้ไขโดยผู้ดูแลระบบ\)/.test(leaveFormAdminSrc) &&
  /ผลการพิจารณา \(แก้ไขโดยผู้ดูแลระบบ\)/.test(leaveFormAdminSrc),
  'LeaveForm: เฉพาะ admin + edit แสดงส่วนกำหนดผู้อนุมัติและผลการพิจารณา');
check(/:id="'lf-admin-chosen-' \+ lv"/.test(leaveFormAdminSrc) &&
  /v-model="adminChosen\[lv\]"/.test(leaveFormAdminSrc) &&
  /chosen_level1_id/.test(leaveFormAdminSrc) && /chosen_level2_id/.test(leaveFormAdminSrc) &&
  /chosen_level3_id/.test(leaveFormAdminSrc) &&
  /leave\/approver-candidates\?scope=' \+ encodeURIComponent\(props\.scope\) \+ '&level=' \+ lv/.test(leaveFormAdminSrc) &&
  /canChangeApprovers/.test(leaveFormAdminSrc),
  'LeaveForm: เลือกผู้อนุมัติได้ทุกขั้น (chosen_level1/2/3) จากรายชื่อคอลัมน์นั้น + ขั้นที่อนุมัติแล้วแสดงผู้พิจารณาเดิม');
check(/const LEAVE_ADMIN_CHOICES = \{\s*1: \['ตรวจสอบแล้ว'\],\s*2: \['เห็นควรอนุญาต', 'ไม่เห็นควรอนุญาต'\],\s*3: \['อนุญาต', 'ไม่อนุญาต'\],\s*\}/.test(leaveFormAdminSrc) &&
  /:id="'lf-ap-' \+ a\.level \+ '-' \+ opt"/.test(leaveFormAdminSrc) &&
  /toggleAdminChoice\(a, opt, \$event\.target\.checked\)/.test(leaveFormAdminSrc) &&
  /:id="'lf-ap-pos-' \+ a\.level"/.test(leaveFormAdminSrc) &&
  /adminPositionOptions\(a\)/.test(leaveFormAdminSrc) &&
  /:id="'lf-ap-note-' \+ a\.level"/.test(leaveFormAdminSrc),
  'LeaveForm: ปุ่มติ๊ก อนุญาต/ไม่อนุญาต/เห็นควรอนุญาต + ตำแหน่งที่ลงนาม + ข้อความความเห็น ของทุกขั้นที่อนุมัติแล้ว');
check(/if \(props\.record && isAdminUser\.value && adminLoaded\.value\)/.test(leaveFormAdminSrc) &&
  /fd\.append\('approval_data', JSON\.stringify\(adminAppr\.value\.map/.test(leaveFormAdminSrc) &&
  /choices: a\.choices/.test(leaveFormAdminSrc) &&
  /fd\.append\('chosen_level1_id', adminChosen\.value\[1\] \|\| ''\)/.test(leaveFormAdminSrc) &&
  /fd\.append\('chosen_level2_id', adminChosen\.value\[2\] \|\| ''\)/.test(leaveFormAdminSrc) &&
  /fd\.append\('chosen_level3_id', adminChosen\.value\[3\] \|\| ''\)/.test(leaveFormAdminSrc),
  'LeaveForm save: ส่ง approval_data + chosen_level1/2/3 เฉพาะ admin edit');
check(/const LEAVE_DOC_CHOICES = \{[\s\S]{0,200}?2: \['เห็นควรอนุญาต', 'ไม่เห็นควรอนุญาต'\][\s\S]{0,120}?3: \['อนุญาต', 'ไม่อนุญาต'\]/.test(leaveDocAdminSrc) &&
  /function docChoicesOf\(s, level\)/.test(leaveDocAdminSrc) &&
  /if \(Number\(level\) === 3\) return \['อนุญาต'\]/.test(leaveDocAdminSrc) &&
  /docChoiceChecked\(signerL3, 3, opt\)/.test(leaveDocAdminSrc) &&
  /docChoiceChecked\(signerL2, 2, opt\)/.test(leaveDocAdminSrc),
  'LeaveDoc: แสดงปุ่มติ๊กตาม approval_data[].choices (ใบลาเดิมยังติ๊ก อนุญาต เหมือนเดิม)');

check(/if \(lvl === 1\) return Number\(r\.chosen_level1_id\) > 0/.test(leavePageAdminSrc) &&
  /if \(lvl === 1\) return Number\(r\.chosen_level1_id\) === Number\(Auth\.user\.id\)/.test(leavePageAdminSrc) &&
  /if \(lv === 1 && Number\(r\.chosen_level1_id\)\) continue/.test(leavePageAdminSrc),
  'LeavePage: รองรับ chosen_level1_id ใน myLevels + ตัวกรองรายการของเจ้าหน้าที่การลา');
check(/const LEAVE_ADMIN_CHOICES = \{[\s\S]{0,240}?3: \['อนุญาต', 'ไม่อนุญาต'\]/.test(reqLeaveAdminSrc) &&
  /adminChosenPatch/.test(reqLeaveAdminSrc) &&
  /UPDATE leave_requests SET chosen_level1_id = \?, chosen_level2_id = \?, chosen_level3_id = \? WHERE id = \?/.test(reqLeaveAdminSrc) &&
  /ขั้นที่ \$\{lv\} อนุมัติแล้ว ไม่สามารถเปลี่ยนผู้อนุมัติของขั้นนี้ได้/.test(reqLeaveAdminSrc) &&
  /const candidates = await approvals\.leaveApproverCandidates\(scope, lv\)/.test(reqLeaveAdminSrc),
  'backend PUT /leaves/:id: admin เปลี่ยน chosen_level1/2/3 เฉพาะขั้นที่ยังไม่อนุมัติ + ตรวจรายชื่อ + ไม่แตะขั้นที่อนุมัติแล้ว');
check(/if \(isAdmin && b\.approval_data !== undefined\)/.test(reqLeaveAdminSrc) &&
  /entry\.choices = picked/.test(reqLeaveAdminSrc) &&
  /if \(p\.note !== undefined\) entry\.note = String\(p\.note \|\| ''\)\.slice\(0, 2000\)/.test(reqLeaveAdminSrc) &&
  /if \(p\.position !== undefined\) entry\.position = String\(p\.position \|\| ''\)\.slice\(0, 300\)/.test(reqLeaveAdminSrc) &&
  /const allowed = LEAVE_ADMIN_CHOICES\[lv\] \|\| \[\]/.test(reqLeaveAdminSrc) &&
  /const level = \[1, 2, 3\]\.includes\(lvRaw\) \? lvRaw : 2/.test(reqLeaveAdminSrc),
  'backend: admin แก้ approval_data[].note/position/choices (เฉพาะขั้นที่มีอยู่จริง) + candidates รองรับ level 1');
check(/if \(row && lv === 1 && Number\(row\.chosen_level1_id\)\) return \[Number\(row\.chosen_level1_id\)\]/.test(approvalsLeaveAdminSrc) &&
  /if \(Number\(row\.chosen_level1_id\) && !levels\.includes\(1\)\) levels\.push\(1\)/.test(approvalsLeaveAdminSrc) &&
  /ขั้นที่อนุมัติไปแล้วต้องไม่หายจากสาย/.test(approvalsLeaveAdminSrc),
  'approvals.js: chosen_level1_id ใช้เลือกผู้ตรวจสอบ + สายไม่ลดขั้นที่อนุมัติแล้ว');
check(/\\`chosen_level1_id\\` int\(11\) DEFAULT NULL/.test(dbLeaveAdminSrc) &&
  /\['leave_requests', 'chosen_level1_id', 'chosen_level1_id INT DEFAULT NULL'\]/.test(dbLeaveAdminSrc),
  'db.js: เพิ่มคอลัมน์ leave_requests.chosen_level1_id (schema + COLUMN_MIGRATIONS)');
check(/test-leave-admin-edit/.test(verifyLeaveAdminSrc) &&
  existsSync(join(ROOT, '..', 'backend', 'scripts', 'test-leave-admin-edit.js')),
  'มีเทสต์ test-leave-admin-edit ใน npm run verify');

/* ── [85] แก้ไขคำขอไปราชการ: admin แก้ "วันที่พิจารณา" ของขั้นที่ 1/2/3 (ผู้ใช้สั่ง 22 ธ.ค. 2569) ── */
console.log('\n[85] ✎ แก้ไขคำขอไปราชการ (สพป./สถานศึกษา): admin แก้ "วันที่พิจารณา" ของแต่ละขั้นได้');

const travelFormDateSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'TravelForm.vue'), 'utf8');
const reqTravelDateSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8');
check(/at: a\.at \|\| '',/.test(travelFormDateSrc) &&
  /atDate: String\(a\.at \|\| ''\)\.slice\(0, 10\)/.test(travelFormDateSrc) &&
  /<ThaiDateField :id="'tf-ap-date-' \+ a\.level" v-model="a\.atDate" \/>/.test(travelFormDateSrc) &&
  /วันที่พิจารณา/.test(travelFormDateSrc),
  'TravelForm: การ์ดผลการพิจารณาแต่ละขั้นมีช่อง ThaiDateField "วันที่พิจารณา" (id tf-ap-date-<level>)');
check(/at: a\.atDate[\s\S]{0,260}?String\(a\.atDate\)\.slice\(0, 10\)/.test(travelFormDateSrc) &&
  /String\(a\.at\)\.length > 10[\s\S]{0,120}?String\(a\.at\)\.slice\(10\)/.test(travelFormDateSrc) &&
  /approval_data: approvalPatch/.test(travelFormDateSrc),
  'TravelForm: ส่ง at (วันที่ + เวลาเดิม) ไปกับ approval_data โดยไม่แตะฟิลด์อื่น');
check(/if \(p\.at !== undefined\) \{[\s\S]{0,300}?const mAt = rawAt\.match\(\/\^\(\\d\{4\}-\\d\{2\}-\\d\{2\}\)\(\?:\[ T\]\(\\d\{2\}:\\d\{2\}:\\d\{2\}\)\)\?\$\/\)[\s\S]{0,160}?entry\.at = mAt\[1\] \+ ' ' \+ \(mAt\[2\] \|\| '00:00:00'\)/.test(reqTravelDateSrc) &&
  /entry\.at = ''/.test(reqTravelDateSrc),
  'backend: PUT /travel/:id รับ approval_data[].at (YYYY-MM-DD หรือ YYYY-MM-DD HH:MM:SS) อัปเดตเฉพาะ entry.at');

/* ── [86] หนังสือรับสถานศึกษา: ป้ายระดับความสำคัญก่อนเรื่อง + สถานะ 🔒 ลับ กระพริบช้า ๆ (ผู้ใช้สั่ง 23 ธ.ค. 2569) ── */
console.log('\n[86] หนังสือรับสถานศึกษา: ป้ายระดับความสำคัญก่อนเรื่อง + สถานะ 🔒 ลับ กระพริบช้า ๆ');

const docsPagePrioritySrc = readFileSync(join(ROOT, 'src', 'pages', 'DocumentsPage.vue'), 'utf8');
const docsLibPrioritySrc = readFileSync(join(ROOT, 'src', 'lib', 'documents.js'), 'utf8');
check(/export const DOC_PRIORITY_META = \{[\s\S]{0,260}?normal: \{ label: 'ปกติ', color: '#10b981' \}[\s\S]{0,120}?urgent: \{ label: 'ด่วน', color: '#f59e0b' \}[\s\S]{0,140}?very_urgent: \{ label: 'ด่วนมาก', color: '#f97316' \}[\s\S]{0,140}?most_urgent: \{ label: 'ด่วนที่สุด', color: '#ef4444' \}/.test(docsLibPrioritySrc) &&
  /export function docPriorityMeta\(priority\)/.test(docsLibPrioritySrc) &&
  /return \{ key: 'normal', \.\.\.DOC_PRIORITY_META\.normal \}/.test(docsLibPrioritySrc),
  'documents.js: DOC_PRIORITY_META/docPriorityMeta ครบ 4 ระดับ พร้อมสีเดียวกับฟอร์มส่งหนังสือ');
{
  const mod = await import('../src/lib/documents.js');
  const meta = mod.docPriorityMeta ? mod.docPriorityMeta('most_urgent') : {};
  const fallback = mod.docPriorityMeta ? mod.docPriorityMeta('') : {};
  check(meta.label === 'ด่วนที่สุด' && meta.color === '#ef4444' && meta.key === 'most_urgent' &&
    fallback.label === 'ปกติ' && fallback.color === '#10b981',
    'docPriorityMeta: คืนป้าย/สีถูกต้อง และค่าไม่รู้จัก/ว่างตกเป็น ปกติ',
    JSON.stringify({ meta, fallback }));
}
check(/import \{ docTypeMeta, parseFiles, docPriorityMeta \} from '\.\.\/lib\/documents\.js'/.test(docsPagePrioritySrc) &&
  /function priorityOf\(r\) \{\s*\n\s*return docPriorityMeta\(r && r\.priority\);/.test(docsPagePrioritySrc) &&
  /function isSecretDoc\(r\) \{\s*\n\s*return Number\(r && r\.is_secret\) === 1;/.test(docsPagePrioritySrc) &&
  /if \(t === 'incoming' && isSchoolUser\.value\) \{\s*\n\s*cols\.push\(\{ key: 'title', label: 'เรื่อง', kind: 'subject' \}\)/.test(docsPagePrioritySrc) &&
  !/return \{ \.\.\.base, secret: true \}/.test(docsPagePrioritySrc),
  'DocumentsPage: ใช้ป้ายระดับความสำคัญเฉพาะแท็บ incoming ของสถานศึกษา · ไม่มีสถานะลับในคอลัมน์สถานะแล้ว');
check(/<template v-else-if="c\.kind === 'subject'">/.test(docsPagePrioritySrc) &&
  /<template v-if="isSecretDoc\(r\)">[\s\S]{0,260}?<span class="priority-badge secret-subject-badge" title="หนังสือลับ">🔒 ลับ<\/span\s*>[\s\S]{0,120}?<span class="subject-text">\{\{ r\.title \}\}<\/span>/.test(docsPagePrioritySrc) &&
  /:class="'p-' \+ priorityOf\(r\)\.key"/.test(docsPagePrioritySrc) &&
  /:style="\{ background: priorityOf\(r\)\.color \}"/.test(docsPagePrioritySrc) &&
  /\{\{ priorityOf\(r\)\.label \}\}[\s\S]{0,80}?<span class="subject-text">\{\{ r\.title \}\}<\/span>/.test(docsPagePrioritySrc),
  'DocumentsPage template: หนังสือลับแสดงป้าย 🔒 ลับ กรอบแดงในคอลัมน์ "เรื่อง" แทนป้ายระดับความสำคัญ (ไม่ใช่ ปกติ)');
check(!/c\.cell\(r\)\.secret/.test(docsPagePrioritySrc) &&
  !/status-stack/.test(docsPagePrioritySrc) &&
  !/secret-status/.test(docsPagePrioritySrc) &&
  /if \(t === 'incoming'\) \{[\s\S]{0,900}?return base;[\s\S]{0,40}?\n\s*\},/.test(docsPagePrioritySrc),
  'DocumentsPage: เอา "🔒 ลับ" ออกจากคอลัมน์ "สถานะ" แล้ว (แสดงเฉพาะ อ่านแล้ว/ใหม่/ส่งกลับ)');
check(/font-size: 8\.5px;/.test(docsPagePrioritySrc) &&
  /@keyframes priorityBlinkSlow \{[\s\S]{0,120}?0%, 100% \{ opacity: 1; \}[\s\S]{0,80}?50% \{ opacity: \.35; \}/.test(docsPagePrioritySrc) &&
  /\.priority-badge\.p-very_urgent,\s*\n\.priority-badge\.p-most_urgent \{\s*\n\s*animation: priorityBlinkSlow 2\.4s ease-in-out infinite;/.test(docsPagePrioritySrc) &&
  /\.priority-badge\.secret-subject-badge \{[\s\S]{0,420}?border: 1\.5px solid #dc2626;[\s\S]{0,260}?animation: priorityBlinkSlow 2\.4s ease-in-out infinite;/.test(docsPagePrioritySrc) &&
  /@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,260}?\.priority-badge\.secret-subject-badge \{ animation: none; \}/.test(docsPagePrioritySrc),
  'CSS: 🔒 ลับ กรอบสีแดงตัวหนังสือแดง กระพริบช้า 2.4 วินาที + เคารพ reduced-motion');

/* ── [87] ✎ แก้ไขการจองยานพาหนะ: ช่อง "กรณีเปลี่ยนแปลงพนักงานขับรถ" ต่อจากส่วนพนักงานขับรถ (ผู้ใช้สั่ง 23 ธ.ค. 2569) ── */
console.log('\n[87] ✎ แก้ไขการจองยานพาหนะ: เพิ่มช่อง "กรณีเปลี่ยนแปลงพนักงานขับรถ" ต่อจากพนักงานขับรถ');

const vehiclesPageDriverNoteSrc = readFileSync(join(ROOT, 'src', 'pages', 'VehiclesPage.vue'), 'utf8');
const opsDriverNoteSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'ops.js'), 'utf8');
const dbDriverNoteSrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
check(/const eb = ref\(\{ vehicle_id: '', date: '', date_to: '', start_time: '', end_time: '', total_days: 1, driver_name: '', driver_change_note: '' \}\)/.test(vehiclesPageDriverNoteSrc) &&
  /driver_name: r\.driver_name \|\| '',\s*\n\s*driver_change_note: r\.driver_change_note \|\| '',/.test(vehiclesPageDriverNoteSrc) &&
  /driver_name: eb\.value\.driver_name,\s*\n\s*driver_change_note: eb\.value\.driver_change_note,/.test(vehiclesPageDriverNoteSrc),
  'VehiclesPage: eb มี driver_change_note · เติมค่าเดิมตอนเปิดแก้ไข · ส่งไปกับ PUT /vehicle-bookings/:id/edit');
check(/<label for="vb-edit-driver-change-note">กรณีเปลี่ยนแปลงพนักงานขับรถ \(ใส่ชื่อพนักงานขับรถ พร้อมเหตุผลที่เปลี่ยน\)<\/label>[\s\S]{0,340}?<textarea\s+id="vb-edit-driver-change-note"\s+v-model="eb\.driver_change_note"/.test(vehiclesPageDriverNoteSrc) &&
  (() => {
    const iD = vehiclesPageDriverNoteSrc.indexOf('id="vb-edit-driver"');
    const iN = vehiclesPageDriverNoteSrc.indexOf('id="vb-edit-driver-change-note"');
    const iB = vehiclesPageDriverNoteSrc.indexOf('<label>ผู้จอง</label>', iN);
    return iD >= 0 && iN > iD && iB > iN;
  })(),
  'VehiclesPage template: ช่องพิมพ์ข้อความ "กรณีเปลี่ยนแปลงพนักงานขับรถ (ใส่ชื่อพนักงานขับรถ พร้อมเหตุผลที่เปลี่ยน)" อยู่ต่อจากส่วนพนักงานขับรถ');
check(/const driverChangeNote = ownerOnly[\s\S]{0,180}?\.trim\(\)\.slice\(0, 2000\)/.test(opsDriverNoteSrc) &&
  /SET vehicle_id=\?, date=\?, start_time=\?, date_to=\?, end_time=\?, total_days=\?, driver_name=\?, driver_change_note=\?, destination=\?/.test(opsDriverNoteSrc) &&
  /driverName \|\| null,\s*\n\s*driverChangeNote \|\| null,/.test(opsDriverNoteSrc),
  'backend PUT /vehicle-bookings/:id/edit: รับ/บันทึก driver_change_note (ผู้จองแก้ไม่ได้ · ตัดที่ 2000 ตัวอักษร)');
check(/\\`driver_change_note\\` mediumtext DEFAULT NULL,/.test(dbDriverNoteSrc) &&
  /\['vehicle_bookings', 'driver_change_note', 'driver_change_note MEDIUMTEXT COLLATE utf8mb4_bin'\]/.test(dbDriverNoteSrc),
  'db.js: คอลัมน์ vehicle_bookings.driver_change_note (schema + COLUMN_MIGRATIONS)');
check(/note: row\.value && row\.value\.driver_change_note \? `กรณีเปลี่ยนแปลงพนักงานขับรถ: \$\{row\.value\.driver_change_note\}` : null,/.test(vehicleDocSrc) &&
  /<div\s+\n\s+v-if="s\.note"\s+\n\s+class="doc-driver-change-note"\s+\n\s+style="[^"]*font-size: 14px; font-weight: 300[^"]*"/.test(vehicleDocSrc) &&
  vehicleDocSrc.indexOf('{{ s.pre }}') < vehicleDocSrc.indexOf('v-if="s.note"') &&
  !/if \(r\.driver_change_note\) out\.push\(line\(/.test(vehicleDocSrc),
  'VehicleDoc: แสดงข้อความ driver_change_note ในส่วนของเจ้าหน้าที่ บรรทัดต่อจาก "เห็นควรให้..." (ไม่ใช่ใน lines)');

/* ── [88] ▭ ทะเบียนหนังสือส่ง: ปุ่มแก้ไขใช้เลขเดิมในรายการ ไม่รันเลขใหม่ (ผู้ใช้สั่ง 23 ธ.ค. 2569) ── */
console.log('\n[88] ▭ ทะเบียนหนังสือส่ง: แก้ไขรายการ → ใช้เลขเดิมในรายการ ไม่รันเลขใหม่');

const outgoingEditSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsOutgoingFormModal.vue'), 'utf8');
const documentsFormSrc = readFileSync(join(ROOT, 'src', 'lib', 'documents-form.js'), 'utf8');
check(/export function parseOutgoingDocNo\(docNo\)/.test(documentsFormSrc) &&
  /04110/.test(documentsFormSrc),
  'documents-form.js: parseOutgoingDocNo แยกรูปแบบเลขหนังสือส่ง');
{
  const mod = await import('../src/lib/documents-form.js');
  const school = mod.parseOutgoingDocNo ? mod.parseOutgoingDocNo('ที่ ศธ 04110.0001/2') : null;
  const officeWor = mod.parseOutgoingDocNo ? mod.parseOutgoingDocNo('ที่ ศธ 04110/ว123') : null;
  const office = mod.parseOutgoingDocNo ? mod.parseOutgoingDocNo('ที่ ศธ 04110/45') : null;
  check(school && school.noMain === '0001' && school.noSchool === '2' && school.noWor === false &&
    officeWor && officeWor.noMain === '123' && officeWor.noWor === true &&
    office && office.noMain === '45' && office.noWor === false,
    'parseOutgoingDocNo: รองรับรูปแบบสถานศึกษา (04110.0001/2) และสำนักงาน (04110/ว123, 04110/45)',
    JSON.stringify({ school, officeWor, office }));
}
check(/const isEdit = !!d\.value\.id;/.test(outgoingEditSrc) &&
  /if \(isEdit\) \{\s*\n\s*const parsedNo = parseOutgoingDocNo\(d\.value\.doc_no\);/.test(outgoingEditSrc) &&
  /else \{\s*\n\s*const next = await fetchNextDocNo\('outgoing'\);/.test(outgoingEditSrc) &&
  /if \(!isEdit && schoolPrefix\.value\) noMain\.value = schoolPrefix\.value;/.test(outgoingEditSrc),
  'DocumentsOutgoingFormModal: แก้ไข → ใช้เลขเดิมจาก doc_no โดยไม่เรียก fetchNextDocNo และไม่ทับด้วย schoolPrefix');
check(/fd\.append\('doc_no', fullDocNo\.value\)/.test(outgoingEditSrc) &&
  /if \(d\.value\.id \|\| isSchoolUser\.value\) return;/.test(outgoingEditSrc),
  'บันทึกส่งเลขที่หนังสือตามฟอร์ม (เลขเดิมเมื่อไม่ได้แก้) · เปลี่ยนวันที่ขณะแก้ไขไม่ดึงเลขรันใหม่');

/* ── [89] ธีมคริสต์มาส/ปีใหม่ 2570 ชั่วคราว 26 ธ.ค. 69 – 4 ม.ค. 70 (ผู้ใช้สั่ง 26 ธ.ค. 2569) ── */
console.log('\n[89] ธีมคริสต์มาส/ปีใหม่ 2570 ชั่วคราว (26 ธ.ค. 69 – 4 ม.ค. 70) + เอฟเฟกต์ไม่บังการใช้งาน');

const christmasLibSrc = readFileSync(join(ROOT, 'src', 'lib', 'christmas-theme.js'), 'utf8');
const christmasUseSrc = readFileSync(join(ROOT, 'src', 'lib', 'use-christmas-theme.js'), 'utf8');
const christmasEffectsSrc = readFileSync(join(ROOT, 'src', 'components', 'ChristmasEffects.vue'), 'utf8');
const christmasSceneSrc = readFileSync(join(ROOT, 'src', 'components', 'ChristmasLoginScene.vue'), 'utf8');
const appThemeSrc = readFileSync(join(ROOT, 'src', 'App.vue'), 'utf8');
const loginModalThemeSrc = readFileSync(join(ROOT, 'src', 'components', 'auth', 'LoginModal.vue'), 'utf8');
const appModalThemeSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'AppModal.vue'), 'utf8');
const homeThemeSrc = readFileSync(join(ROOT, 'src', 'pages', 'HomePage.vue'), 'utf8');
check(/CHRISTMAS_THEME_START_ISO = '2026-12-25T17:00:00\.000Z'/.test(christmasLibSrc) &&
  /CHRISTMAS_THEME_END_ISO = '2027-01-04T17:00:00\.000Z'/.test(christmasLibSrc) &&
  /export function isChristmasThemeActive\(now = new Date\(\)\)/.test(christmasLibSrc),
  'christmas-theme.js: ช่วงวันที่ 26 ธ.ค. 69 00:00 ถึง 4 ม.ค. 70 23:59:59 (+07)');
{
  const mod = await import('../src/lib/christmas-theme.js');
  const fn = mod.isChristmasThemeActive;
  const before = fn(Date.parse('2026-12-25T16:59:59.000Z')); // 25 ธ.ค. 23:59:59 +07
  const start = fn(Date.parse('2026-12-25T17:00:00.000Z')); // 26 ธ.ค. 00:00:00 +07
  const end = fn(Date.parse('2027-01-04T16:59:59.000Z')); // 4 ม.ค. 23:59:59 +07
  const after = fn(Date.parse('2027-01-04T17:00:00.000Z')); // 5 ม.ค. 00:00:00 +07
  check(before === false && start === true && end === true && after === false,
    'isChristmasThemeActive: เปิด 26 ธ.ค. 69 00:00 น. · ปิดเองหลัง 4 ม.ค. 70 23:59:59 น.',
    JSON.stringify({ before, start, end, after }));
}
check(/setInterval\([\s\S]{0,160}?isChristmasThemeActive\(\)/.test(christmasUseSrc) &&
  /onBeforeUnmount\([\s\S]{0,120}?clearInterval\(timer\)/.test(christmasUseSrc),
  'use-christmas-theme: ตรวจซ้ำทุก 30 วินาที → เลยกำหนดแล้วธีมหายเองโดยไม่ต้องรีเฟรช/Deploy');
check(/<ChristmasLoginScene v-if="christmasActive && loginOpen" \/>/.test(appThemeSrc) &&
  /<ChristmasEffects \/>/.test(appThemeSrc) &&
  /const showTopbarLights = computed\(\(\) => christmasActive\.value && session\.loggedIn\)/.test(appThemeSrc) &&
  /class="xmas-topbar-lights"/.test(appThemeSrc),
  'App.vue: แสดงฉาก login + ChristmasEffects + ไฟกระพริบหัวเว็บเฉพาะเมื่อถึงกำหนด/ล็อกอิน');
check(/backdrop-class="christmasActive \? 'xmas-login-backdrop' : ''"/.test(loginModalThemeSrc) &&
  /class="ny-greeting ny-greeting-login">สวัสดีปีใหม่ 2570<\/div>/.test(loginModalThemeSrc) &&
  /backdropClass: \{ type: String, default: '' \}/.test(appModalThemeSrc) &&
  /:class="backdropClass"/.test(appModalThemeSrc),
  'หน้าเข้าสู่ระบบ: ใช้ฉากหลังธีมคริสต์มาส + ข้อความ สวัสดีปีใหม่ 2570');
check(/class="ny-greeting ny-greeting-app">สวัสดีปีใหม่ 2570<\/div>/.test(homeThemeSrc) &&
  /import \{ useChristmasTheme \} from '\.\.\/lib\/use-christmas-theme\.js'/.test(homeThemeSrc),
  'หน้าแรก: แสดงข้อความเอฟเฟกต์ สวัสดีปีใหม่ 2570 ในกล่องต้อนรับ');
check(/:class="\{ clickable: !!c\.key, 'xmas-card': christmasActive \}"/.test(homeThemeSrc) &&
  /:class="\{ 'xmas-card': christmasActive \}"/.test(homeThemeSrc) &&
  /\.xmas-card::before \{[\s\S]{0,800}?data:image\/svg\+xml/.test(homeThemeSrc) &&
  /pointer-events: none/.test(homeThemeSrc),
  'การ์ดทุกใบ (การ์ดเมนูหลัก + การ์ดสถิติ/สถานะวันนี้) มีหมวกซานต้ามุมบนซ้ายตอนธีมคริสต์มาส');
check(/mode\.value === 'login'[\s\S]{0,160}?snowTarget = reduceMotion \? 0\.55 : 0\.85/.test(christmasEffectsSrc) &&
  /else if \(mode\.value === 'app'\)[\s\S]{0,80}?snowTarget = reduceMotion \? 0\.35 : 0\.5/.test(christmasEffectsSrc) &&
  !/scheduleBurst|burstTimeout/.test(christmasEffectsSrc) &&
  /pointer-events: none/.test(christmasEffectsSrc) &&
  /prefers-reduced-motion: reduce/.test(christmasEffectsSrc),
  'ChristmasEffects: หิมะตกต่อเนื่องตลอด (login 0.85 · หลังล็อกอิน 0.5) ไม่มีช่วงหยุด · pointer-events none · เคารพ reduced-motion');
check(/document\.body\.classList\.toggle\('xmas-app-bg', !!\(active && logged && !isLoginOpen\)\)/.test(appThemeSrc) &&
  /body\.xmas-app-bg \{[\s\S]{0,240}?linear-gradient\(180deg, #d7e8e6/.test(appThemeSrc) &&
  /box-shadow: inset 0 0 190px 55px rgba\(0, 0, 0, 0\.36\)/.test(christmasSceneSrc),
  'เพิ่มความเข้มพื้นหลัง: ฉาก login เข้มขึ้น + พื้นหลังหน้าแอปโทนฤดูหนาว (body.xmas-app-bg)');
check(/class="tree-wrap left"/.test(christmasSceneSrc) &&
  /class="gift g1"/.test(christmasSceneSrc) &&
  /class="santa-stand">🎅<\/div>/.test(christmasSceneSrc) &&
  /class="xmas-login-scene"/.test(christmasSceneSrc) &&
  /pointer-events: none/.test(christmasSceneSrc),
  'ChristmasLoginScene: ต้นคริสต์มาส 3 ต้น + กล่องของขวัญ + ซานต้า + ไฟประดับ (ไม่บังการคลิก)');
check(/\.modal-backdrop\.xmas-login-backdrop \{\s*background: transparent;/.test(appThemeSrc) &&
  /\.ny-greeting\.ny-greeting-app/.test(appThemeSrc) &&
  /\.xmas-mini-bulb \{/.test(appThemeSrc),
  'CSS: การ์ด login โทนคริสต์มาส + ข้อความปีใหม่เรืองแสง + ไฟกระพริบหัวเว็บ');

/* ── [90] เลขหนังสือรับเริ่ม 1 ใหม่ทุกปี + ระบบวันหยุดราชการ (admin) (ผู้ใช้สั่ง 28 ธ.ค. 2569) ── */
console.log('\n[90] เลขหนังสือรับเริ่ม 1 ใหม่ทุกปี + ระบบวันหยุดราชการในเมนู admin');

const adminHolidaySrc = adminRouteSrc;
const opsHolidaySrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'ops.js'), 'utf8');
const reminderHolidaySrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'clock-reminder.js'), 'utf8');
const dbHolidaySrc = readFileSync(join(ROOT, '..', 'backend', 'db.js'), 'utf8');
const holidaysLibSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'holidays.js'), 'utf8');
const holidayPanelSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'HolidayAdminPanel.vue'), 'utf8');
const staffHolidaySrc = readFileSync(join(ROOT, 'src', 'pages', 'StaffPage.vue'), 'utf8');

check(/AND SUBSTRING\(COALESCE\(NULLIF\(date, ''\), created_at\), 1, 4\) = \?/.test(adminHolidaySrc) &&
  /var yCE2 = simdate\.todayISO\(\)\.slice\(0, 4\);/.test(adminHolidaySrc) &&
  /req\.query\.date \|\| ''\)\.match\(\/\^\(\\d\{4\}\)-/.test(adminHolidaySrc),
  'backend /next-doc-no (incoming): นับเฉพาะ reg_no ของปีวันที่รับ → ขึ้นปีใหม่เริ่มที่ 1 (รองรับ ?date=YYYY-MM-DD)');
check(/SUBSTRING\(COALESCE\(NULLIF\(d\.date, ''\), d\.created_at\), 1, 4\) DESC/.test(adminHolidaySrc),
  'ทะเบียนหนังสือรับ: เรียงปีของวันที่รับใหม่→เก่า ก่อนเลขหนังสือรับ (เลขปีใหม่ขึ้นบนสุด)');
check(/CREATE TABLE IF NOT EXISTS \\`holidays\\`/.test(dbHolidaySrc) &&
  /UNIQUE KEY \\`holiday_date\\` \(\\`date\\`\)/.test(dbHolidaySrc) &&
  /async function isPublicHoliday\(iso\)/.test(holidaysLibSrc),
  'db.js/holidays.js: ตาราง holidays + helper ตรวจวันหยุด/เสาร์–อาทิตย์');
check(/router\.get\('\/holidays', auth\.requireAdmin/.test(adminHolidaySrc) &&
  /router\.post\('\/holidays', auth\.requireAdmin/.test(adminHolidaySrc) &&
  /router\.put\('\/holidays\/:id', auth\.requireAdmin/.test(adminHolidaySrc) &&
  /router\.delete\('\/holidays\/:id', auth\.requireAdmin/.test(adminHolidaySrc) &&
  /วันเสาร์–อาทิตย์เป็นวันหยุดปกติอยู่แล้ว/.test(adminHolidaySrc),
  'API /holidays (admin เท่านั้น): GET ตามปี · POST/PUT/DELETE · กันเพิ่มวันเสาร์–อาทิตย์');
check(/import HolidayAdminPanel from '\.\.\/components\/ui\/HolidayAdminPanel\.vue'/.test(staffHolidaySrc) &&
  /key: 'holidays', label: '🎌 วันหยุดราชการ'/.test(staffHolidaySrc) &&
  /<HolidayAdminPanel v-else-if="tab === 'holidays'" \/>/.test(staffHolidaySrc),
  'StaffPage: แท็บ "🎌 วันหยุดราชการ" ในเมนู admin');
check(/id="holiday-year"/.test(holidayPanelSrc) &&
  /v-for="m in months"/.test(holidayPanelSrc) &&
  /class="day-cell"/.test(holidayPanelSrc) &&
  /:class="\{ empty: !c\.day, weekend: c\.isWeekend, holiday: !!c\.holiday, today: c\.isToday \}"/.test(holidayPanelSrc) &&
  /id="holiday-name"/.test(holidayPanelSrc) &&
  /api\.post\('\/holidays', \{ date: form\.value\.date, name \}\)/.test(holidayPanelSrc) &&
  /api\.del\('\/holidays\/' \+ h\.id\)/.test(holidayPanelSrc),
  'HolidayAdminPanel: ปฏิทิน 12 เดือนรายปี · เสาร์–อาทิตย์หยุดปกติ · คลิกวันเพื่อเพิ่ม/แก้ไข/ลบพร้อมชื่อวันหยุด');
check(/id="holiday-summary"/.test(holidayPanelSrc) &&
  /const yearStats = computed\(\(\) => \{/.test(holidayPanelSrc) &&
  /workingDays: Math\.max\(0, weekdays - publicHolidays\)/.test(holidayPanelSrc) &&
  /class="hs-label">วันทำการ<\/div>[\s\S]{0,100}?\{\{ yearStats\.workingDays \}\}/.test(holidayPanelSrc) &&
  /class="hs-label">วันหยุดราชการ<\/div>[\s\S]{0,100}?\{\{ yearStats\.publicHolidays \}\}/.test(holidayPanelSrc) &&
  /class="hs-label">เสาร์–อาทิตย์<\/div>[\s\S]{0,100}?\{\{ yearStats\.weekends \}\}/.test(holidayPanelSrc),
  'HolidayAdminPanel: แสดงสรุปจำนวนวันทำการ / วันหยุดราชการ / เสาร์–อาทิตย์ ของปีที่เลือก (อัปเดตเมื่อเพิ่ม/ลบวันหยุด)');
check(/if \(await holidays\.isPublicHoliday\(today\)\) return;/.test(reminderHolidaySrc) &&
  /const holidays = require\('\.\/holidays'\)/.test(reminderHolidaySrc),
  'clock-reminder: วันหยุดราชการ → ไม่ส่งข้อความเตือนลงเวลา');
check(/async function absentStaffOn\(date, have\) \{[\s\S]{0,220}?if \(await holidays\.isPublicHoliday\(date\)\) return \[\];/.test(opsHolidaySrc),
  'ops.absentStaffOn: วันหยุดราชการ → ไม่แสดง "ไม่ได้ลงชื่อปฏิบัติงาน"');

/* ── [91] ตรวจสอบคำขอลาป่วย ลากิจ ลาคลอด: เพิ่ม "ข้ามผู้อนุมัติขั้นต้น" เหมือนลาพักผ่อน (ผู้ใช้สั่ง 28 ธ.ค. 2569) ── */
console.log('\n[91] ตรวจสอบคำขอลาป่วย ลากิจ ลาคลอด: ข้ามผู้อนุมัติขั้นต้นได้เหมือนลาพักผ่อน');

const leaveReviewSkipSrc = readFileSync(join(ROOT, 'src', 'components', 'ui', 'LeaveReview.vue'), 'utf8');
const requestsSkipSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'requests.js'), 'utf8');
const leaveSkipApprovalsSrc = readFileSync(join(ROOT, '..', 'backend', 'lib', 'approvals.js'), 'utf8');
const vacationSkipTestSrc = readFileSync(join(ROOT, '..', 'backend', 'scripts', 'test-leave-vacation-skip-level2.js'), 'utf8');

check(/<div class="form-group full">\s*<label[^>]*>\s*<input\s+id="lv-skip-level2"[\s\S]{0,400}?ข้ามผู้อนุมัติขั้นต้น/.test(leaveReviewSkipSrc) &&
  !/<div v-if="isVacation" class="form-group full">\s*<label[^>]*>\s*<input\s+id="lv-skip-level2"/.test(leaveReviewSkipSrc),
  'LeaveReview: แสดง checkbox "ข้ามผู้อนุมัติขั้นต้น" (#lv-skip-level2) สำหรับทุกประเภทการลา (ไม่จำกัดเฉพาะลาพักผ่อน)');
check(/body\.skip_level2 = true;[\s\S]{0,160}?body\.chosen_level3_id = Number\(chosenApproverId\.value\);/.test(leaveReviewSkipSrc) &&
  /if \(skipLevel2\.value && !chosenApproverId\.value\)[\s\S]{0,160}?กรุณาเลือกผู้อนุมัติของคำขอนี้/.test(leaveReviewSkipSrc),
  'LeaveReview: ติ๊กข้ามขั้นต้น → ต้องเลือกผู้อนุมัติ (คอลัมน์ ❸) และส่ง skip_level2 + chosen_level3_id');
check(!/row\.leave_type !== 'ลาพักผ่อน'/.test(requestsSkipSrc) &&
  !/ข้ามผู้อนุมัติขั้นต้นใช้ได้เฉพาะคำขอลาพักผ่อนเท่านั้น/.test(requestsSkipSrc) &&
  /if \(skipLevel2\) \{\s*\n\s*if \(!chosenLevel3Id\)/.test(requestsSkipSrc) &&
  /UPDATE leave_requests SET skip_level2 = 1, chosen_level2_id = NULL, chosen_level3_id = \? WHERE id = \?/.test(requestsSkipSrc),
  'backend PUT /leaves/:id/review: รับ skip_level2 ได้ทุกประเภทการลา (ลาป่วย/ลากิจ/ลาคลอด/ลาพักผ่อน) + ยังตรวจผู้อนุมัติคอลัมน์ ❸');
check(/if \(Number\(row\.skip_level2\)\) levels = levels\.filter\(\(lv\) => Number\(lv\) !== 2\)/.test(leaveSkipApprovalsSrc) &&
  /if \(row && lv === 2 && Number\(row\.skip_level2\)\) return \[\];/.test(leaveSkipApprovalsSrc),
  'approvals.js: skip_level2 ตัดขั้น 2 ออกจากสายและไม่มีผู้อนุมัติขั้น 2 (ใช้ทุกประเภทการลา)');
check(/for \(const lt of \['ลาป่วย', 'ลากิจ', 'ลาคลอดบุตร'\]\)/.test(vacationSkipTestSrc) &&
  /skip_level2: true, chosen_level3_id: chosen3/.test(vacationSkipTestSrc),
  'test-leave-vacation-skip-level2: เพิ่มทดสอบข้ามขั้นต้นของลาป่วย ลากิจ ลาคลอด');

/* ── [92] ▲ ส่งหนังสือไปสถานศึกษา: หนังสือลับแบบ "ไม่ใส่รหัส" (ผู้ใช้สั่ง 28 ธ.ค. 2569) ── */
console.log('\n[92] ▲ ส่งหนังสือไปสถานศึกษา: ตัวเลือก "ไม่ใส่รหัส" — คงสถานะลับแต่เปิดได้ทันที');

const docsViewSecretSrc = readFileSync(join(ROOT, 'src', 'views', 'DocumentsView.js'), 'utf8');
const adminSecretSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
const secretNoCodeTestSrc = readFileSync(join(ROOT, '..', 'backend', 'scripts', 'test-doc-secret-no-code.js'), 'utf8');

check(/id: 'send-secret-no-code'/.test(docsViewSecretSrc) &&
  /let secretNoCode = false;/.test(docsViewSecretSrc) &&
  /'ไม่ใส่รหัส'/.test(docsViewSecretSrc) &&
  /secretNoCodeChk\.onchange = function \(\) \{[\s\S]{0,160}?secretNoCode = !!secretNoCodeChk\.checked;/.test(docsViewSecretSrc),
  'DocumentsView (ส่งหนังสือไปสถานศึกษา): secretPanel มี checkbox "ไม่ใส่รหัส" (#send-secret-no-code)');
check(/fd\.append\('is_secret', '1'\);[\s\S]{0,160}?fd\.append\('secret_no_code', '1'\);/.test(docsViewSecretSrc) &&
  /if \(c1\.length < 4\)[\s\S]{0,180}?fd\.append\('secret_code', c1\);/.test(docsViewSecretSrc) &&
  /secretCodeFields\.style\.display = secretNoCode \? 'none' : 'block'/.test(docsViewSecretSrc),
  'DocumentsView: ติ๊กไม่ใส่รหัส → ส่ง is_secret=1 + secret_no_code=1 (ไม่ต้องกรอกรหัส · ซ่อนช่องรหัส) · ไม่ติ๊ก → ต้องตั้งรหัส ≥4 และส่ง secret_code');
check(/const secretNoCode = b\.secret_no_code === true/.test(adminSecretSrc) &&
  /if \(isSecretVal && !secretNoCode && secretCode\.length < SECRET_MIN_LEN\)/.test(adminSecretSrc) &&
  /const secretHash = isSecretVal && !secretNoCode \? await auth\.hashPassword\(secretCode\) : null;/.test(adminSecretSrc) &&
  /const hasSecretHash = !!row\.secret_code_hash;/.test(adminSecretSrc) &&
  /row\.secret_no_code = !hasSecretHash;/.test(adminSecretSrc) &&
  /if \(!hasSecretHash\) \{\s*\n\s*row\.locked = false;/.test(adminSecretSrc) &&
  /if \(!Number\(row\.is_secret\)\) \{\s*\n\s*row\.locked = false;/.test(adminSecretSrc),
  'backend: secret_no_code → is_secret=1, secret_code_hash=NULL, prepareDocRows ไม่ล็อก (locked=false) แต่ยังคง is_secret=1');
check(/if \(!hasSecretHash\) \{\s*\n\s*row\.locked = false;\s*\n\s*\} else \{[\s\S]{0,300}?row\.locked = !\(isAdmin \|\| Number\(row\.created_by\) === uid \|\| unlocked\.has\(Number\(row\.id\)\)\);/.test(adminSecretSrc) &&
  /if \(row\.locked\) \{[\s\S]{0,160}?row\.title = SECRET_TITLE;/.test(adminSecretSrc),
  'backend: หนังสือลับแบบตั้งรหัสยังปิดบังข้อมูลจนกว่าจะปลดล็อกด้วยรหัสเหมือนเดิม');
check(/is_secret=1 \+ secret_no_code=1/.test(secretNoCodeTestSrc) &&
  /locked=false/.test(secretNoCodeTestSrc) &&
  /ปลดล็อกด้วยรหัสถูก → 200/.test(secretNoCodeTestSrc),
  'มีเทสต์ test-doc-secret-no-code (ไม่ใส่รหัสเปิดได้ทันที · ตั้งรหัสยังต้องปลดล็อก)');

/* ── [93] กันเลขที่หนังสือส่ง (ของ สพป.) ซ้ำ — แก้ URL date + ตรวจซ้ำฝั่งเซิร์ฟเวอร์ (ผู้ใช้สั่ง 28 ธ.ค. 2569) ── */
console.log('\n[93] กันเลขที่หนังสือส่งของ สพป. ซ้ำ: fetchNextDocNo แยก date + เซิร์ฟเวอร์ตอบ 409 พร้อมเลขถัดไป');

const docNoDupFormLibSrc = readFileSync(join(ROOT, 'src', 'lib', 'documents-form.js'), 'utf8');
const docNoDupModalSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsOutgoingFormModal.vue'), 'utf8');
const docNoDupClientSrc = readFileSync(join(ROOT, 'src', 'api', 'client.js'), 'utf8');
const docNoDupBackendSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
const docNoDupTestSrc = readFileSync(join(ROOT, '..', 'backend', 'scripts', 'test-outgoing-doc-no-dup.js'), 'utf8');

check(/export async function fetchNextDocNo\(type, date\)/.test(docNoDupFormLibSrc) &&
  /url \+= '&date=' \+ encodeURIComponent\(String\(date\)\)/.test(docNoDupFormLibSrc) &&
  /fetchNextDocNo\('outgoing', iso\)/.test(docNoDupModalSrc) &&
  !/fetchNextDocNo\('outgoing&date='/.test(docNoDupModalSrc),
  'documents-form.js: fetchNextDocNo(type, date) ส่ง &date แยกเป็น query param · ฟอร์มเปลี่ยนวันที่เรียก fetchNextDocNo(\'outgoing\', iso) (ไม่ตกไปคืนเลขหนังสือรับ)');
check(/if \(e && e\.status === 409 && e\.data && e\.data\.next && !isSchoolUser\.value\)/.test(docNoDupModalSrc) &&
  /noMain\.value = String\(e\.data\.next\)/.test(docNoDupModalSrc) &&
  /err\.data = data;/.test(docNoDupClientSrc),
  'DocumentsOutgoingFormModal: เจอ 409 ที่มี next → เปลี่ยนช่องเลขเป็นเลขถัดไป + แจ้งเตือนให้กดบันทึกอีกครั้ง · client.js แนบ err.data');
check(/function outgoingDocNoKey\(docNo\)/.test(docNoDupBackendSrc) &&
  /const OFFICE_OUTGOING_DOC_NO_RE = \/\^ที่\\s\*ศธ\\s\*04110\\s\*\\\/\\s\*\(ว\?\)\\s\*\(\[0-9\]\+\)\$\/;/.test(docNoDupBackendSrc) &&
  /return 'office:' \+ String\(parseInt\(m\[2\], 10\)\);/.test(docNoDupBackendSrc) &&
  /function withOutgoingDocNoLock\(task\)/.test(docNoDupBackendSrc),
  'admin.js: normalize เลขหนังสือส่ง สพป. (มี/ไม่มี ว = ชุดเดียวกัน) + คิวล็อกตรวจ+บันทึก');
check(/const isOfficeRegisteredOutgoing = b\.doc_type === 'outgoing' && senderTypeVal === 'registered'/.test(docNoDupBackendSrc) &&
  /if \(insertOutcome\.conflict\) \{[\s\S]{0,160}?return sendOfficeOutgoingDocNoConflict\(res, insertOutcome\.conflict\);/.test(docNoDupBackendSrc) &&
  /code: 'OUTGOING_DOC_NO_DUPLICATE'/.test(docNoDupBackendSrc) &&
  /next: c\.next,/.test(docNoDupBackendSrc),
  'POST /documents: หนังสือส่งทะเบียนของ สพป. เลขซ้ำ → 409 { code: OUTGOING_DOC_NO_DUPLICATE, next } (ลบไฟล์แนบใหม่ด้วย)');
check(/const upIsOfficeRegisteredOutgoing = upDocType === 'outgoing'/.test(docNoDupBackendSrc) &&
  /sameNumberAndYear = outgoingDocNoKey\(upDocNo\) === outgoingDocNoKey\(row\.doc_no\)/.test(docNoDupBackendSrc) &&
  /if \(!sameNumberAndYear\) \{[\s\S]{0,200}?const conflict = await findOfficeOutgoingDocNoConflict\(upDocNo, upDate, id\);/.test(docNoDupBackendSrc) &&
  /if \(updateOutcome\.conflict\) \{/.test(docNoDupBackendSrc) &&
  /return sendOfficeOutgoingDocNoConflict\(res, updateOutcome\.conflict\);/.test(docNoDupBackendSrc),
  'PUT /documents/:id: ตรวจเลขซ้ำเมื่อเปลี่ยนเลข/ปี (แถวเก่าที่ซ้ำยังแก้หัวเรื่องได้) → 409 + next');
check(/POST พร้อมกันสองคำขอเลขเดียวกัน → สำเร็จ 1 · 409 1/.test(docNoDupTestSrc) &&
  /OUTGOING_DOC_NO_DUPLICATE/.test(docNoDupTestSrc) &&
  /แถวเก่าที่ซ้ำอยู่ก่อนแล้ว/.test(docNoDupTestSrc),
  'มีเทสต์ test-outgoing-doc-no-dup (ซ้ำ→409, มี/ไม่มี ว, ยิงพร้อมกัน, ปีอื่น, แก้แถวเก่า, PUT ชนเลข)');

/* ── [94] ซานตาคอส + กวาง + เลื่อนบิน: ใช้รูป PNG ที่ผู้ใช้ให้มา (กลับด้าน) แทน emoji (ผู้ใช้สั่ง 28 ธ.ค. 2569) ── */
console.log('\n[94] ซานตาคอส + กวาง + เลื่อนบิน: ใช้รูป PNG xmas-santa-sleigh.png (กลับด้าน) แทน emoji');

const xmasEffectsSvgSrc = readFileSync(join(ROOT, 'src', 'components', 'ChristmasEffects.vue'), 'utf8');
const xmasSleighPng = readFileSync(join(ROOT, 'src', 'assets', 'xmas-santa-sleigh.png'));

check(xmasSleighPng.length > 10000 &&
  xmasSleighPng.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'assets/xmas-santa-sleigh.png: ไฟล์ PNG จริง (มีหัวไฟล์ PNG · ผู้ใช้ให้รูปมา)');

check(/import santaSleighUrl from '\.\.\/assets\/xmas-santa-sleigh\.png'/.test(xmasEffectsSvgSrc) &&
  /<img class="xmas-santa-img" :src="santaSleighUrl" alt="" draggable="false" \/>/.test(xmasEffectsSvgSrc) &&
  !/🎅<span class="sleigh">/.test(xmasEffectsSvgSrc) &&
  !/\.xmas-santa-flight \.sleigh/.test(xmasEffectsSvgSrc),
  'ChristmasEffects.vue: ใช้ <img :src="santaSleighUrl"> จาก PNG แทน emoji 🎅🛷🦌🦌 และเอา CSS .sleigh/.magic เดิมออก');

check(/\.xmas-santa-img \{[\s\S]{0,240}?height: 84px;[\s\S]{0,80}?width: auto;[\s\S]{0,80}?transform: scaleX\(-1\);/.test(xmasEffectsSvgSrc) &&
  /\.xmas-santa-flight\.xmas-santa-app \.xmas-santa-img \{ height: 64px; \}/.test(xmasEffectsSvgSrc) &&
  /\.xmas-santa-flight\.xmas-santa-app \.xmas-santa-img \{ height: 52px; \}/.test(xmasEffectsSvgSrc) &&
  /translate\(\$\{-22\}vw, \$\{startY\}px\) scale\(\$\{isApp \? 0\.82 : 1\}\)/.test(xmasEffectsSvgSrc) &&
  /translate\(\$\{118\}vw, \$\{endY\}px\) scale\(\$\{isApp \? 0\.82 : 1\}\)/.test(xmasEffectsSvgSrc) &&
  /duration: isApp \? 10000 : 11000/.test(xmasEffectsSvgSrc),
  'ChristmasEffects: รูปสูง 84px (login) / 64px (app) · กลับด้านรูป scaleX(-1) · เลื่อนช้าลง 10 วิ (app) / 11 วิ (login) · ยังซ่อนเมื่อ prefers-reduced-motion');

/* ── [95] ดาวระยิบระยับเป็นทางยาวด้านหลังรูปซานต้า (ผู้ใช้สั่ง 28 ธ.ค. 2569) ── */
console.log('\n[95] ดาวระยิบระยับเป็นทางยาวด้านหลังรูปซานต้า (เคลื่อนตามรูป)');

check(/const trailStars = \[/.test(xmasEffectsSvgSrc) &&
  (xmasEffectsSvgSrc.match(/\{ x: \d+, y: \d+, s: \d+, d: \d+\.\d+, dl: \d+\.\d+, ch: '[✦✧★]', c: '#[0-9a-f]{6}' \}/g) || []).length === 18,
  'ChristmasEffects: trailStars = ดาว 18 ดวง (ตำแหน่ง/ขนาด/จังหวะกระพริบ/สี ครบทุกดวง)');
check(/<div class="xmas-star-trail" aria-hidden="true">[\s\S]{0,420}?v-for="\(st, i\) in trailStars"[\s\S]{0,420}?class="trail-star"[\s\S]{0,360}?animationDuration: st\.d \+ 's'[\s\S]{0,120}?animationDelay: '-' \+ st\.dl \+ 's'/.test(xmasEffectsSvgSrc),
  'ChristmasEffects: template มี .xmas-star-trail + v-for trailStars + class .trail-star พร้อม style ตำแหน่ง/ขนาด/สี/จังหวะกระพริบ');
check(/\.xmas-star-trail \{[\s\S]{0,160}?right: 100%;[\s\S]{0,80}?width: 320px;/.test(xmasEffectsSvgSrc) &&
  /\.xmas-santa-flight\.xmas-santa-app \.xmas-star-trail \{ width: 240px; \}/.test(xmasEffectsSvgSrc) &&
  /\.trail-star \{[\s\S]{0,260}?animation-name: xmasStarTwinkle;[\s\S]{0,140}?animation-iteration-count: infinite;/.test(xmasEffectsSvgSrc) &&
  /@keyframes xmasStarTwinkle \{[\s\S]{0,100}?opacity: 0\.12; transform: translate\(-50%, -50%\) scale\(0\.55\) rotate\(0deg\);[\s\S]{0,100}?opacity: 1; transform: translate\(-50%, -50%\) scale\(1\.2\) rotate\(25deg\);/.test(xmasEffectsSvgSrc) &&
  /@media \(prefers-reduced-motion: reduce\) \{\s*\.xmas-santa-flight \{ display: none !important; \}/.test(xmasEffectsSvgSrc),
  'ChristmasEffects: ทางดาวยาว 320px (login) / 240px (app) ต่อท้ายรูปทางซ้าย · กระพริบด้วย xmasStarTwinkle · reduced-motion ซ่อนทั้งรูปและทางดาว');

/* ── [96] ซานต้า+กวาง+เลื่อนบิน: จบรอบแล้วเริ่มรอบใหม่ใน 10 วินาที (ผู้ใช้สั่ง 28 ธ.ค. 2569) ── */
console.log('\n[96] ซานต้า+กวาง+เลื่อนบิน: บินจบรอบ → รอ 10 วินาที → เริ่มรอบใหม่ (ไม่ใช้ setInterval เดิม)');

check(/const NEXT_ROUND_DELAY_MS = 10000;/.test(xmasEffectsSvgSrc) &&
  /waitThenLaunch\(isApp \? 11000 : 9000, token\)/.test(xmasEffectsSvgSrc) &&
  /anim\.finished\.then\(\(\) => \{[\s\S]{0,220}?santaAnim = null;[\s\S]{0,120}?waitThenLaunch\(NEXT_ROUND_DELAY_MS, myToken\);/.test(xmasEffectsSvgSrc) &&
  /function launchSanta\(token\)/.test(xmasEffectsSvgSrc) &&
  /if \(token !== santaToken\) return;/.test(xmasEffectsSvgSrc) &&
  /if \(document\.hidden\) \{[\s\S]{0,200}?waitThenLaunch\(NEXT_ROUND_DELAY_MS, token\);/.test(xmasEffectsSvgSrc),
  'ChristmasEffects: หลัง anim.finished ของแต่ละรอบ → waitThenLaunch(10000) เริ่มรอบใหม่ · ครั้งแรกยัง 9/11 วิ · ซ่อนแท็บเลื่อนรอบ · กัน callback เก่าด้วย santaToken');

check(!/setInterval\(/.test(xmasEffectsSvgSrc) &&
  !/santaFirstTimer/.test(xmasEffectsSvgSrc) &&
  /function stopSanta\(\) \{[\s\S]{0,200}?santaToken \+= 1;[\s\S]{0,160}?clearSantaTimer\(\);[\s\S]{0,260}?old\.cancel\(\)/.test(xmasEffectsSvgSrc) &&
  /onBeforeUnmount\(\(\) => \{[\s\S]{0,180}?stopSanta\(\);/.test(xmasEffectsSvgSrc),
  'ChristmasEffects: เลิกใช้ setInterval เดิม (23/38 วิ) · เปลี่ยนโหมด/ปิดธีม/ออกจากหน้า → stopSanta ยกเลิก timer + แอนิเมชัน + token กันรอบเก่า');

/* ── [97] ✉ ส่งไปรษณีย์ภายในเขต: ตั้งชื่อไฟล์ + อ่านชื่อไฟล์ไทย · ✎ แก้ไขหนังสือราชการ: ดึง/ลบ/เพิ่ม/แก้ชื่อไฟล์ (ผู้ใช้สั่ง 29 ธ.ค. 2569) ── */
console.log('\n[97] ส่งไปรษณีย์ภายในเขต: ตั้งชื่อไฟล์/อ่านชื่อไฟล์ไทย · แก้ไขหนังสือส่ง: ดึงไฟล์เดิม+ชื่อ แล้วลบ/เพิ่ม/แก้ชื่อได้');

const postalFilesViewSrc = readFileSync(join(ROOT, 'src', 'views', 'DocumentsView.js'), 'utf8');
const outgoingFilesModalSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsOutgoingFormModal.vue'), 'utf8');
const incomingFilesModalSrc = readFileSync(join(ROOT, 'src', 'components', 'documents', 'DocumentsIncomingFormModal.vue'), 'utf8');
const adminEditFilesSrc = readFileSync(join(ROOT, '..', 'backend', 'routes', 'admin.js'), 'utf8');
const outgoingEditFilesTestSrc = readFileSync(join(ROOT, '..', 'backend', 'scripts', 'test-outgoing-edit-files.js'), 'utf8');

check(/postalFileNameHistory[\s\S]{0,160}?api\.get\('\/doc-suggest\?kind=filename'\)/.test(postalFilesViewSrc) &&
  /id: 'postal-filename-list'/.test(postalFilesViewSrc) &&
  /postalFileNameHistory\.map\(function \(n\) \{ return UI\.h\('option'/.test(postalFilesViewSrc),
  'DocumentsView (ส่งไปรษณีย์ภายในเขต): โหลดชื่อไฟล์ที่เคยตั้ง + datalist #postal-filename-list');
check(/function addPostalFileRow\(val, givenName\)/.test(postalFilesViewSrc) &&
  /nameInp = UI\.h\('input', \{[\s\S]{0,240}?placeholder: 'ตั้งชื่อไฟล์ \(ไม่บังคับ\)'[\s\S]{0,240}?list: 'postal-filename-list'/.test(postalFilesViewSrc) ||
  /nameInp = UI\.h\('input', \{[\s\S]{0,240}?list: 'postal-filename-list'[\s\S]{0,240}?placeholder: 'ตั้งชื่อไฟล์ \(ไม่บังคับ\)'/.test(postalFilesViewSrc),
  'DocumentsView (ส่งไปรษณีย์ภายในเขต): แต่ละแถวไฟล์แนบมีช่อง "ตั้งชื่อไฟล์ (ไม่บังคับ)" + datalist');
check(/inp\.onchange = function \(\) \{[\s\S]{0,360}?docFileSizeError\(f\)[\s\S]{0,320}?nameInp\.value = String\(f\.name \|\| ''\)/.test(postalFilesViewSrc) &&
  /if \(givenName\) \{[\s\S]{0,140}?nameInp\.value = String\(givenName\)/.test(postalFilesViewSrc),
  'DocumentsView (ส่งไปรษณีย์ภายในเขต): เลือกไฟล์ → อ่านชื่อไฟล์จริงรวมภาษาไทยมาเติมช่องตั้งชื่อ (เว้นแต่ผู้ใช้แก้ชื่อเอง) + เติมชื่อเดิมจาก prefill');
check(/var postalFiles = \[\];[\s\S]{0,120}?var postalFileNames = \[\];[\s\S]{0,520}?postalFiles\.push\(f\);[\s\S]{0,120}?postalFileNames\.push\(ni \? ni\.value\.trim\(\) : ''\);/.test(postalFilesViewSrc) &&
  /postalFiles\.forEach\(function\(f\) \{ fd\.append\('files', f\); \}\);/.test(postalFilesViewSrc) &&
  /fd\.append\('file_names', JSON\.stringify\(postalFileNames\)\);/.test(postalFilesViewSrc),
  'DocumentsView (ส่งไปรษณีย์ภายในเขต): ตอนบันทึกส่ง files + file_names ตรงกันเฉพาะแถวที่มีไฟล์จริง');
check(/if \(entry && entry\.file\) addPostalFileRow\(entry\.file, entry\.givenName \|\| ''\);/.test(postalFilesViewSrc) &&
  /async openPostalFromRegistry\(row\)[\s\S]{0,420}?loadDocAttachmentEntries\(row\)[\s\S]{0,240}?await this\.openPostalForm\(files, \{/.test(postalFilesViewSrc),
  'DocumentsView: prefill ไฟล์จากทะเบียน/ลงทะเบียนรับ ส่งทั้ง File + ชื่อไฟล์เดิม (givenName) เข้าฟอร์มส่งไปรษณีย์');

check(/const oldFileRows = ref\(\[\]\);/.test(outgoingFilesModalSrc) &&
  /const removedOld = ref\(\[\]\);/.test(outgoingFilesModalSrc) &&
  /if \(isEdit\) \{\s*\n\s*const paths = parseFiles\(d\.value\.file\);[\s\S]{0,180}?const names = parseNames\(d\.value\.file_names\);/.test(outgoingFilesModalSrc) &&
  /oldFileRows\.value = paths\.map\(\(p, i\) => \{/.test(outgoingFilesModalSrc),
  'DocumentsOutgoingFormModal (✎ แก้ไขหนังสือราชการ): ตอนแก้ไขดึงไฟล์แนบเดิม + ชื่อไฟล์ (file_names) ของหนังสือนั้นเข้ามา');
check(/v-for="o in keptOldFiles"/.test(outgoingFilesModalSrc) &&
  /v-model="o\.name"/.test(outgoingFilesModalSrc) &&
  /@click="removeOldFileRow\(o\)"/.test(outgoingFilesModalSrc) &&
  /v-for="r in fileRows"/.test(outgoingFilesModalSrc) &&
  /v-model="r\.name"/.test(outgoingFilesModalSrc) &&
  /@input="r\.nameAuto = false"/.test(outgoingFilesModalSrc) &&
  /<datalist id="of-filename-list">/.test(outgoingFilesModalSrc),
  'DocumentsOutgoingFormModal: มีแถวไฟล์เดิม (แก้ชื่อ/ลบ) + แถวไฟล์ใหม่ (เลือกไฟล์/ตั้งชื่อ/ลบ) + datalist ชื่อไฟล์');
check(/row\.name = String\(f\.name \|\| ''\)\.trim\(\)/.test(outgoingFilesModalSrc) &&
  /if \(f && \(!String\(row\.name \|\| ''\)\.trim\(\) \|\| row\.nameAuto\)\)/.test(outgoingFilesModalSrc),
  'DocumentsOutgoingFormModal: เลือกไฟล์ใหม่ → อ่านชื่อไฟล์จริง (รวมภาษาไทย) มาเติมช่องตั้งชื่ออัตโนมัติ');
check(/const keptOld = keptOldFiles\.value\.map\(\(o\) => \(\{ path: o\.path, name: String\(o\.name \|\| ''\)\.trim\(\) \}\)\);/.test(outgoingFilesModalSrc) &&
  /fd\.append\('file_names', JSON\.stringify\(keptOld\.map\(\(o\) => o\.name\)\.concat\(newEntries\.map\(\(e\) => e\.name\)\)\)\);/.test(outgoingFilesModalSrc) &&
  /fd\.append\('remove_files', JSON\.stringify\(removedOld\.value\)\);/.test(outgoingFilesModalSrc) &&
  /fd\.append\('merge_files', '1'\);/.test(outgoingFilesModalSrc),
  'DocumentsOutgoingFormModal: ส่ง file_names เรียง [ไฟล์เดิมที่เหลือ, ไฟล์ใหม่] + remove_files + merge_files=1 (เฉพาะตอนแก้ไข)');
check(/async function loadAttachmentEntries\(paths, names\)/.test(incomingFilesModalSrc) &&
  /givenName: String\(names\[i\] \|\| ''\)\.trim\(\)/.test(incomingFilesModalSrc) &&
  /files: allEntries\.length[\s\S]{0,180}?entries\.map\(\(e\) => \(\{ file: e\.file, givenName: String\(e\.name \|\| ''\)\.trim\(\) \}\)\)/.test(incomingFilesModalSrc),
  'DocumentsIncomingFormModal: ส่งไฟล์ + ชื่อไฟล์เดิม (givenName) ต่อเข้า openPostalForm ครบทั้งไฟล์เดิมและใหม่');
check(/const mergeKeepOld = b\.merge_files === true \|\| b\.merge_files === '1'/.test(adminEditFilesSrc) &&
  /if \(\(Number\(b\.is_registered\) === 1 && row\.file\) \|\| mergeKeepOld\) \{/.test(adminEditFilesSrc) &&
  /var oldFiles = allOldFiles\.filter\(function \(f\) \{ return !removePaths\.includes\(f\); \}\);/.test(adminEditFilesSrc) &&
  /var mergedFiles = oldFiles\.concat\(restFiles\.filter\(function\(f\) \{ return !oldFiles\.includes\(f\); \}\)\);/.test(adminEditFilesSrc),
  'admin.js PUT /documents/:id: merge_files=1 → เก็บไฟล์เดิมที่เหลือ (ตัดเฉพาะ remove_files) + ต่อไฟล์ใหม่ท้ายสุด · ลบไฟล์ที่เอาออกเฉพาะหลัง UPDATE สำเร็จ');
check(/merge_files=1: ลบไฟล์ A \+ แนบไฟล์ C \+ เปลี่ยนชื่อที่เหลือ/.test(outgoingEditFilesTestSrc) &&
  /merge_files=1: ลบไฟล์ทั้งหมด/.test(outgoingEditFilesTestSrc) &&
  /ส่งไปรษณีย์ภายในเขตมีช่องตั้งชื่อไฟล์/.test(outgoingEditFilesTestSrc),
  'มีเทสต์ test-outgoing-edit-files (เพิ่ม/ลบ/แก้ชื่อไฟล์ + merge_files + ฟอร์มส่งไปรษณีย์ตั้งชื่อไฟล์ไทย)');

console.log('');
console.log(`ผ่าน ${pass} · ไม่ผ่าน ${fail}`);
process.exit(fail ? 1 : 0);