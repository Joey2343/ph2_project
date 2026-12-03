'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { schoolCodeOf } = require('./school-code');

const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/**
 * ===== คู่มือการเพิ่มเมนู upload ใหม่ =====
 *
 * ขั้นตอน:
 * 1. เพิ่มชื่อโฟล์เดอร์ใน SUBFOLDERS (ชื่อโฟล์เดอร์ = ชื่อเมนูภาษาอังกฤษ)
 * 2. สร้าง upload object ด้วย createMenuUpload()
 * 3. ใน route file ใช้ upload object นั้น
 * 4. เก็บ path ใน DB เป็น 'subfolder/filename'
 * 5. Frontend ใช้ '/uploads/' + path จาก DB
 *
 * ตัวอย่างการเพิ่มเมนูใหม่ (เช่น "รายงาน"):
 *   const uploadReports = createMenuUpload('reports');
 *   // ใน route:
 *   router.post('/reports', uploadReports.single('file'), ...);
 *   // เก็บใน DB:
 *   const filePath = 'reports/' + req.file.filename;
 */

// ===== โฟล์เดอร์ย่อยตามเมนู =====
// เพิ่มชื่อโฟล์เดอร์ใหม่ที่นี่เมื่อมีเมนู upload ใหม่
const SUBFOLDERS = [
  'documents',    // หนังสือราชการ
  'staff',        // ข้อมูลเจ้าหน้าที่ (รูปโปรไฟล์, ลายเซ็น)
  'profile',      // ลงทะเบียน/แก้ไขโปรไฟล์
  'vehicles',     // ยานพาหนะ (รูปรถ)
  'memos',        // บันทึกข้อความ
  'travel',       // ไปราชการ
  'leaves',       // ขอลา
  'honors',       // เกียรติบัตรที่บันทึกไว้ (พร้อมพิมพ์)
  'schools',      // พิกัดโรงเรียน (รูปความเสียหายจากภัยธรรมชาติ)
  // เพิ่มใหม่ที่นี่ เช่น: 'reports', 'budgets', 'training'
];
SUBFOLDERS.forEach(sub => {
  const dir = path.join(UPLOAD_DIR, sub);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// ===== Filters =====
const imageFilter = (req, file, cb) => {
  if (/^image\//.test(file.mimetype)) return cb(null, true);
  cb(new Error('ไฟล์ต้องเป็นรูปภาพ (jpg, png, gif, webp) เท่านั้น'));
};

const fileFilter = (req, file, cb) => {
  if (/^(image\/|application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|application\/vnd\.ms-excel|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|text\/|application\/zip)/.test(file.mimetype)) {
    return cb(null, true);
  }
  cb(new Error('ประเภทไฟล์ไม่ได้รับอนุญาต (อนุญาต: รูปภาพ, PDF, Word, Excel, เอกสารข้อความ, ZIP)'));
};

// ===== Factory Functions =====

/**
 * สร้าง multer upload object สำหรับเมนูใหม่
 *
 * @param {string} subfolder - ชื่อโฟล์เดอร์ (ต้องมีใน SUBFOLDERS)
 * @param {object} options
 * @param {boolean} options.imageOnly - อนุญาตเฉพาะรูปภาพ (default: false)
 * @param {number} options.fileSize - ขนาดไฟล์สูงสุด bytes (default: 10MB)
 * @param {number} options.fieldSize - ขนาด field สูงสุด bytes (default: undefined)
 * @returns {multer} multer instance
 *
 * ตัวอย่าง:
 *   const upload = createMenuUpload('reports');                    // ไฟล์ทั่วไป 10MB
 *   const upload = createMenuUpload('reports', { imageOnly: true }); // รูปภาพเท่านั้น 5MB
 *   const upload = createMenuUpload('reports', { fileSize: 20 * 1024 * 1024 }); // 20MB
 */
function createMenuUpload(subfolder, options = {}) {
  if (!SUBFOLDERS.includes(subfolder)) {
    console.warn(`[uploads] Warning: subfolder '${subfolder}' is not in SUBFOLDERS list. Add it to avoid issues.`);
  }
  const destDir = path.join(UPLOAD_DIR, subfolder);
  const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, destDir),
    filename: (req, file, cb) => {
      const ext = (path.extname(file.originalname) || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
      const safe = (ext || '.bin').slice(0, 10);
      cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${safe}`);
    },
  });
  const opts = { storage };
  if (options.imageOnly) {
    opts.fileFilter = imageFilter;
    opts.limits = { fileSize: options.fileSize || 5 * 1024 * 1024 };
  } else {
    opts.fileFilter = fileFilter;
    opts.limits = { fileSize: options.fileSize || 10 * 1024 * 1024 };
  }
  if (options.fieldSize) opts.limits.fieldSize = options.fieldSize;
  return withLimitNotice(multer(opts), opts.limits.fileSize);
}

// ===== Upload objects สำหรับแต่ละเมนู (สร้างด้วย createMenuUpload) =====

const uploadDocuments = createMenuUpload('documents');
const uploadStaff    = createMenuUpload('staff', { imageOnly: true });
const uploadProfile  = createMenuUpload('profile', { imageOnly: true });
const uploadVehicles = createMenuUpload('vehicles', { imageOnly: true });
const uploadMemos    = createMenuUpload('memos', { fileSize: 5 * 1024 * 1024, fieldSize: 8 * 1024 * 1024 });
const uploadTravel   = createMenuUpload('travel');
const uploadLeaves   = createMenuUpload('leaves');

// Legacy aliases
const uploadImages    = uploadProfile;
const uploadFiles     = uploadDocuments;
const uploadMemoFiles = uploadMemos;

// ===== Helpers =====

/**
 * ห่อ middleware ของ multer เพื่อให้ error มีขนาดที่จำกัดติดมาด้วย
 *
 * ⚠️ ทำไมต้องมี
 *   multer ส่ง `MulterError` ที่มีแค่ code/field — **ไม่มี `limit`**
 *   → `uploadErrorHandler` จึงต้องใช้ค่า fallback 5 MB เสมอ
 *   เคยทำให้ผู้ใช้เห็น "ไม่เกิน 5 MB" ทั้งที่ตั้งไว้ 20 MB (หนังสือราชการ)
 *
 * @param {import('multer').Multer} instance
 * @param {number} limit ไบต์
 */
function withLimitNotice(instance, limit) {
  const wrap = (name) => (...args) => {
    const mw = instance[name](...args);
    return (req, res, next) => mw(req, res, (err) => {
      if (err && err.code === 'LIMIT_FILE_SIZE' && !err.limit) {
        try { err.limit = limit; } catch (e) { /* ignore */ }
      }
      next(err);
    });
  };
  return {
    single: wrap('single'),
    array: wrap('array'),
    fields: wrap('fields'),
    any: wrap('any'),
    none: wrap('none'),
  };
}

function uploadErrorHandler(err, req, res, next) {
  if (err) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      const mb = Math.round((err.limit || 5 * 1024 * 1024) / 1024 / 1024);
      return res.status(400).json({ error: `ไฟล์ใหญ่เกินไป — แต่ละไฟล์ต้องไม่เกิน ${mb} MB` });
    }
    if (err.code === 'LIMIT_FIELD_VALUE') {
      return res.status(400).json({ error: 'ข้อความหรือเนื้อหายาวเกินไป — กรุณาลดขนาดเนื้อหา แล้วลองใหม่' });
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: 'จำนวนไฟล์แนบเกินกำหนด' });
    }
    return res.status(400).json({ error: err.message || 'การอัปโหลดไฟล์ล้มเหลว' });
  }
  next();
}

/**
 * แปลงค่าในคอลัมน์ไฟล์ → รายการชื่อไฟล์ (string เดี่ยว / JSON array / JSON object เดียว)
 *
 * ⚠️ ทำไมต้องมี
 * คอลัมน์ไฟล์บางตัวเก็บไฟล์ได้หลายไฟล์ เช่น documents.file
 *   1 ไฟล์  → "documents/a.png"
 *   2+ ไฟล์ → '["documents/a.png","documents/b.png"]'   ← JSON array
 * ถ้าส่งค่า array เข้าไปในโค้ดที่คิดว่าเป็นชื่อไฟล์เดี่ยว
 * มันจะเห็น "/" ข้างใน JSON → ประกอบเป็นพาที่ไม่มีจริง → ไม่ลบอะไรเลย
 * (เคยเกิดจริง: ลบหนังสือที่มี 2+ ไฟล์แนบ แล้วไฟล์ค้างบนดิสก์ทุกครั้ง)
 */
function parseFileList(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.filter((f) => typeof f === 'string' && f);
  const s = String(value).trim();
  if (!s) return [];
  if (s[0] === '[' || s[0] === '{') {
    try {
      const d = JSON.parse(s);
      if (Array.isArray(d)) return d.filter((f) => typeof f === 'string' && f);
      if (d && typeof d.file === 'string' && d.file) return [d.file];
      return [];
    } catch (e) {
      // ไม่ใช่ JSON → ถือว่าเป็นชื่อไฟล์ธรรมดา (ข้อมูลเก่าบางแถวอาจเป็นแบบนี้)
    }
  }
  return [s];
}

/** ลบไฟล์เดี่ยวจากดิสก์ (รับได้ทั้งแบบมีโฟลเดอร์ข้างหน้า และแบบชื่อไฟล์เปล่า) */
function deleteOneFile(name) {
  if (!name || name.includes('..') || name.startsWith('/')) return;
  if (name.includes('/')) {
    const p = path.join(UPLOAD_DIR, name);
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return;
  }
  for (const sub of SUBFOLDERS) {
    const p = path.join(UPLOAD_DIR, sub, name);
    // loop-exit: ลบจากโฟลเดอร์ย่อยแรกที่เจอแล้วจบ ไม่ลบซ้ำทั้งหมด
    if (fs.existsSync(p)) { fs.unlinkSync(p); return; } // loop-exit
  }
  const p = path.join(UPLOAD_DIR, name);
  if (fs.existsSync(p)) fs.unlinkSync(p);
}

/**
 * ลบไฟล์ที่ผูกกับรายการ (รองรับทั้งไฟล์เดี่ยว และ JSON array ที่เก็บในคอลัมน์)
 * เรียกจุดเดียวจบทุกกรณี — ไม่ต้องให้ผู้เรียกไปแยกเองว่าเป็น array หรือไม่
 */
function deleteUploadedFile(name) {
  for (const f of parseFileList(name)) deleteOneFile(f);
}

function renameAsCitizen(oldName, citizenId, kind) {
  if (!oldName) return null;
  const ext = path.extname(oldName) || '.bin';
  /*
   * ใส่ timestamp ต่อท้ายชื่อไฟล์ (ผู้ใช้สั่ง 26 พ.ย. 2569)
   *   เดิมชื่อคงที่ เช่น `<citizen>_photo.jpg` → เปลี่ยนรูปใหม่แล้ว URL เดิม
   *   เบราว์เซอร์จึงยังแสดงรูปเก่าจากแคช (เหมือนแก้รูปไม่ติด)
   *   · ยังคงรูป `<citizen>_photo...` ไว้ให้เครื่องมือตรวจไฟล์กำพร้าจับได้
   */
  const stamp = Date.now().toString(36);
  const newName = `${citizenId}_${kind}_${stamp}${ext.toLowerCase()}`;
  let oldPath = null;
  if (oldName.includes('/')) {
    oldPath = path.join(UPLOAD_DIR, oldName);
  } else {
    for (const sub of SUBFOLDERS) {
      const p = path.join(UPLOAD_DIR, sub, oldName);
      if (fs.existsSync(p)) { oldPath = p; break; }
    }
    if (!oldPath) oldPath = path.join(UPLOAD_DIR, oldName);
  }
  const newPath = path.join(UPLOAD_DIR, 'staff', newName);
  if (!fs.existsSync(oldPath)) return oldName;
  if (fs.existsSync(newPath) && oldPath !== newPath) fs.unlinkSync(newPath);
  fs.renameSync(oldPath, newPath);
  return `staff/${newName}`;
}


// ===== Dynamic Upload (separate folders by school) =====
// ⚠️ ใช้ schoolCodeOf() — บัญชีสถานศึกษาที่ school_code ว่าง (บั๊กเดิม) ไฟล์จะไปกองที่โฟลเดอร์กลาง
function getUploadSubdir(req, subfolder) {
  const code = schoolCodeOf(req.user);
  if (code) return code + '/' + subfolder;
  return subfolder;
}

function createDynamicUpload(subfolder, options) {
  if (!SUBFOLDERS.includes(subfolder)) {
    console.warn('[uploads] Warning: subfolder ' + subfolder + ' is not in SUBFOLDERS list.');
  }
  var storage = multer.diskStorage({
    destination: function(req, file, cb) {
      var dir = path.join(UPLOAD_DIR, getUploadSubdir(req, subfolder));
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: function(req, file, cb) {
      var ext = (path.extname(file.originalname) || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
      var safe = (ext || '.bin').slice(0, 10);
      cb(null, Date.now() + '-' + crypto.randomBytes(4).toString('hex') + safe);
    },
  });
  var opts = { storage: storage };
  if (options && options.imageOnly) {
    opts.fileFilter = imageFilter;
    opts.limits = { fileSize: options.fileSize || 5 * 1024 * 1024 };
  } else {
    opts.fileFilter = fileFilter;
    opts.limits = { fileSize: (options && options.fileSize) || 10 * 1024 * 1024 };
  }
  if (options && options.fieldSize) opts.limits.fieldSize = options.fieldSize;
  return withLimitNotice(multer(opts), opts.limits.fileSize);
}
module.exports = {
  UPLOAD_DIR, SUBFOLDERS, createMenuUpload, createDynamicUpload, getUploadSubdir,
  uploadDocuments, uploadStaff, uploadProfile, uploadVehicles,
  uploadMemos, uploadTravel, uploadLeaves,
  uploadImages, uploadFiles, uploadMemoFiles,
  uploadErrorHandler, deleteUploadedFile, parseFileList, renameAsCitizen,
};
