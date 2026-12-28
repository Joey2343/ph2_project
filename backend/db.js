'use strict';
/**
 * ฐานข้อมูลระบบศูนย์กลางการบริหารจัดการ สพป.แพร่ เขต 2
 *
 * ใช้ MariaDB 11.4 ตัวเดียว (ตรงกับเซิร์ฟเวอร์จริง) — ดู docs/adr/0007-mariadb-only.md
 *
 * โครงสร้าง schema, migrations และข้อมูลตั้งต้นทั้งหมดยกมาจากระบบรุ่นเดิม
 * เปลี่ยนเฉพาะ: เป็น async และเขียน SQL ให้เป็น MariaDB โดยตรง
 *
 * เรียกใช้:
 *   const db = require('./db');          // ได้ facade เดียวกันที่ routes/ ใช้
 *   await db.init();                    // เปิดการเชื่อมต่อ
 *   await db.bootstrap();               // สร้าง schema + migration + seed
 */
const db = require('./db/index');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

// ── Schema ──────────────────────────────────────────────────────────────────
// DDL เป็น MariaDB จริง ไม่ต้องแปลงอะไรอีก
// ─────────────────────────────────────────────────────────────────────────────
//  SCHEMA_SQL — schema จริงของ MariaDB 11.4
//
//  ทุกครั้งที่แก้ ให้แก้ที่นี่ที่เดียว แล้วให้ server สร้าง/ปรับตอนบูต
//  (server.js → bootstrap() → exec(SCHEMA_SQL) แล้ว migrate() เติมคอลัมน์ที่ขาด)
//
//  ⚠️ เพิ่มคอลัมน์ใหม่ต้องเพิ่มใน COLUMN_MIGRATIONS ด้วยเสมอ
//     ครอบคลุมแล้ว CI จะเตือนถ้าตกหล่น
// ─────────────────────────────────────────────────────────────────────────────
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS \`academic_projects\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`name\` mediumtext NOT NULL,
  \`kind\` varchar(255) DEFAULT 'project',
  \`detail\` mediumtext DEFAULT NULL,
  \`date_from\` mediumtext DEFAULT NULL,
  \`date_to\` mediumtext DEFAULT NULL,
  \`status\` varchar(255) NOT NULL DEFAULT 'planned',
  \`responsible\` mediumtext DEFAULT NULL,
  \`budget\` double DEFAULT 0,
  \`result\` mediumtext DEFAULT NULL,
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`budgets\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`year\` int(11) DEFAULT NULL,
  \`category\` mediumtext NOT NULL,
  \`plan\` double DEFAULT 0,
  \`note\` mediumtext DEFAULT NULL,
  \`sort\` int(11) DEFAULT 0,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`budget_transactions\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`budget_id\` int(11) NOT NULL,
  \`date\` mediumtext DEFAULT NULL,
  \`description\` mediumtext DEFAULT NULL,
  \`amount\` double NOT NULL,
  \`type\` varchar(255) NOT NULL DEFAULT 'expense',
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`disasters\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`type\` mediumtext NOT NULL,
  \`title\` mediumtext NOT NULL,
  \`location\` mediumtext DEFAULT NULL,
  \`district\` mediumtext DEFAULT NULL,
  \`date\` mediumtext DEFAULT NULL,
  \`time\` mediumtext DEFAULT NULL,
  \`detail\` mediumtext DEFAULT NULL,
  \`damage\` mediumtext DEFAULT NULL,
  \`status\` varchar(255) NOT NULL DEFAULT 'reported',
  \`user_id\` int(11) DEFAULT NULL,
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  \`requester_snapshot\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`documents\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`doc_type\` mediumtext NOT NULL,
  \`doc_no\` mediumtext DEFAULT NULL,
  \`title\` mediumtext NOT NULL,
  \`from_org\` mediumtext DEFAULT NULL,
  \`to_org\` mediumtext DEFAULT NULL,
  \`date\` mediumtext DEFAULT NULL,
  \`category\` mediumtext DEFAULT NULL,
  \`file\` mediumtext DEFAULT NULL,
  \`note\` mediumtext DEFAULT NULL,
  \`created_by\` int(11) DEFAULT NULL,
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  \`sender_type\` varchar(255) DEFAULT 'office',
  \`priority\` varchar(255) DEFAULT 'normal',
  \`body_text\` varchar(8000) DEFAULT '',
  \`reg_no\` varchar(255) DEFAULT '',
  \`workgroup\` varchar(255) DEFAULT '',
  \`school_code\` mediumtext DEFAULT NULL,
  \`person_name\` varchar(255) DEFAULT '',
  \`person_school\` varchar(255) DEFAULT '',
  \`honor_signer\` varchar(255) DEFAULT '',
  \`honor_template\` varchar(255) DEFAULT '',
  \`honor_saved_file\` varchar(255) DEFAULT '',
  \`is_registered\` int(11) DEFAULT 0,
  \`requester\` varchar(255) DEFAULT '',
  \`officer\` varchar(255) DEFAULT '',
  \`cert_status\` varchar(255) DEFAULT 'กำลังดำเนินการ',
  \`cert_position\` varchar(255) DEFAULT '',
  \`owner_group\` varchar(255) DEFAULT '',
  \`order_registrar\` varchar(255) DEFAULT '',
  \`status\` varchar(255) NOT NULL DEFAULT 'received',
  \`revision_note\` mediumtext DEFAULT NULL,
  \`returned_at\` varchar(30) DEFAULT NULL,
  \`returned_by\` int(11) DEFAULT NULL,
  \`is_secret\` int(11) NOT NULL DEFAULT 0,
  \`secret_code_hash\` varchar(255) DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`document_unlocks\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`session_token\` varchar(191) NOT NULL,
  \`document_id\` int(11) NOT NULL,
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`session_doc\` (\`session_token\`,\`document_id\`),
  KEY \`document_id\` (\`document_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`document_reads\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`doc_id\` int(11) NOT NULL,
  \`user_id\` int(11) NOT NULL,
  \`read_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`doc_id\` (\`doc_id\`,\`user_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`users\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`username\` varchar(191) NOT NULL,
  \`password_hash\` mediumtext NOT NULL,
  \`title\` varchar(255) DEFAULT 'นาย/นาง/นางสาว',
  \`full_name\` mediumtext NOT NULL,
  \`first_name\` mediumtext DEFAULT NULL,
  \`last_name\` mediumtext DEFAULT NULL,
  \`nickname\` mediumtext DEFAULT NULL,
  \`blood_type\` mediumtext DEFAULT NULL,
  \`academic_rank\` mediumtext DEFAULT NULL,
  \`highest_education\` mediumtext DEFAULT NULL,
  \`citizen_id\` varchar(191) DEFAULT NULL,
  \`position\` mediumtext DEFAULT NULL,
  \`workplace\` mediumtext DEFAULT NULL,
  \`phone\` mediumtext DEFAULT NULL,
  \`email\` mediumtext DEFAULT NULL,
  \`telegram_token\` mediumtext DEFAULT NULL,
  \`telegram_chat_id\` mediumtext DEFAULT NULL,
  \`photo\` mediumtext DEFAULT NULL,
  \`signature\` mediumtext DEFAULT NULL,
  \`role\` varchar(255) NOT NULL DEFAULT 'staff',
  \`can_approve\` int(11) NOT NULL DEFAULT 0,
  \`status\` varchar(255) NOT NULL DEFAULT 'pending',
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  \`approved_at\` varchar(30) DEFAULT NULL,
  \`birth_date\` mediumtext DEFAULT NULL,
  \`staff_no\` mediumtext DEFAULT NULL,
  \`user_group\` varchar(255) DEFAULT 'office',
  \`workplace_secondary\` varchar(255) DEFAULT '[]',
  \`current_school\` varchar(255) DEFAULT '',
  \`school_code\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`username\` (\`username\`),
  UNIQUE KEY \`citizen_id\` (\`citizen_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`document_recipients\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`document_id\` int(11) NOT NULL,
  \`user_id\` int(11) NOT NULL,
  \`is_read\` int(11) DEFAULT 0,
  \`read_at\` varchar(30) DEFAULT NULL,
  \`created_at\` varchar(30) DEFAULT current_timestamp(),
  \`as_school\` varchar(255) DEFAULT '',
  PRIMARY KEY (\`id\`),
  KEY \`document_id\` (\`document_id\`),
  KEY \`user_id\` (\`user_id\`),
  CONSTRAINT \`document_recipients_ibfk_1\` FOREIGN KEY (\`document_id\`) REFERENCES \`documents\` (\`id\`) ON DELETE CASCADE,
  CONSTRAINT \`document_recipients_ibfk_2\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\` (\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`document_staff\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`staff_type\` varchar(191) NOT NULL DEFAULT 'office',
  \`user_id\` int(11) NOT NULL,
  \`school_code\` varchar(191) DEFAULT '',
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  \`doc_prefix\` varchar(255) DEFAULT '',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`staff_type\` (\`staff_type\`,\`user_id\`,\`school_code\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

/*
 * สถานศึกษาปลายทางของหนังสือ — เก็บแยกจาก "ผู้รับ" โดยตั้งใจ
 *
 * document_recipients ผูกกับ users ด้วย FK ON DELETE CASCADE
 * → ลบผู้ใช้ออก (เช่น เปลี่ยนตัวเจ้าหน้าที่สารบัญ) แถวผู้รับหายทั้งหมด
 * → สารบัญคนใหม่ของโรงเรียนเดิมจึงไม่เห็นหนังสือเก่า (เจอจริง 25 ต.ค. 2569)
 *
 * ตารางนี้ผูกกับ "โรงเรียน" ไม่ใช่ "บัญชีผู้ใช้" — ลบ/เปลี่ยนเจ้าหน้าที่กี่ครั้งก็ไม่หาย
 * ใช้ตอนกำหนดเจ้าหน้าที่สารบัญสถานศึกษา (sync ผู้รับย้อนหลัง) และกรองทะเบียนหนังสือรับ
 */
CREATE TABLE IF NOT EXISTS \`document_school_targets\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`document_id\` int(11) NOT NULL,
  \`school_code\` varchar(20) NOT NULL DEFAULT '',
  \`created_at\` varchar(30) DEFAULT current_timestamp(),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`document_school\` (\`document_id\`,\`school_code\`),
  KEY \`school_code\` (\`school_code\`),
  CONSTRAINT \`document_school_targets_ibfk_1\` FOREIGN KEY (\`document_id\`) REFERENCES \`documents\` (\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

/*
 * เลขหนังสือของสถานศึกษา — เก็บตาม "โรงเรียน" ไม่ใช่ตามบัญชีผู้ใช้
 *
 * เดิมเก็บใน document_staff.doc_prefix ซึ่งเป็นแถวของผู้ใช้
 * พอลบผู้ใช้ออก (หรือเปลี่ยนตัวสารบัญ) เลขที่ตั้งไว้หายไปด้วย
 * ตอนนี้ย้ายมาเก็บที่ตารางนี้ → ตั้งครั้งเดียวใช้ได้ตลอด แม้เปลี่ยนคน
 * (ยังเขียนสำเนาลง document_staff.doc_prefix เพื่อความเข้ากันได้กับโค้ดเดิม)
 */
/*
 * การลบหนังสือ "เฉพาะฝั่งของตัวเอง" (ผู้ใช้สั่ง 17 ธ.ค. 2569)
 *   · ต้นทางลบ → side='sender' (party = '')
 *   · ปลายทางลบ → side='recipient' (party = 'office' หรือ 'school:<รหัสโรงเรียน>')
 *   ไม่ลบแถว documents จริง → อีกฝ่ายยังเห็นหนังสือ/ไฟล์แนบครบเหมือนเดิม
 *   (รายการที่ซ่อนแล้วจะถูกกรองออกจากรายการ/ป้ายแจ้งเตือนเฉพาะฝ่ายนั้น)
 */
CREATE TABLE IF NOT EXISTS \`document_hides\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`document_id\` int(11) NOT NULL,
  \`side\` varchar(16) COLLATE utf8mb4_bin NOT NULL,
  \`party\` varchar(64) COLLATE utf8mb4_bin NOT NULL DEFAULT '',
  \`created_by\` int(11) DEFAULT NULL,
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`doc_side_party\` (\`document_id\`,\`side\`,\`party\`),
  CONSTRAINT \`document_hides_ibfk_1\` FOREIGN KEY (\`document_id\`) REFERENCES \`documents\` (\`id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`school_doc_prefix\` (
  \`school_code\` varchar(20) NOT NULL,
  \`doc_prefix\` varchar(255) COLLATE utf8mb4_bin DEFAULT '',
  \`updated_at\` varchar(30) DEFAULT current_timestamp(),
  PRIMARY KEY (\`school_code\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

/*
 * คีย์เวิร์ดที่เคยกรอกในช่อง เรื่อง / หนังสือจาก / ถึง / หมายเหตุ ของหนังสือราชการ
 * (ผู้ใช้สั่ง 15 ธ.ค. 2569 — "เก็บคีย์เวิร์ดนี้ไว้ตลอด")
 *
 * เดิมคำแนะนำดึงจากตาราง documents โดยตรง (จำกัด 30/50 รายการ และหายไปถ้าลบหนังสือ)
 * → เก็บสำเนาคีย์เวิร์ดถาวรในตารางนี้ต่างหาก บันทึกทุกครั้งที่สร้าง/แก้หนังสือ
 *   (ไม่เก็บหนังสือลับ is_secret = 1) แล้ว merge เข้ากับคำแนะนำเดิม
 *
 *   field        title | from_org | to_org | note
 *   value_hash   sha256(field + NUL + value) — กันซ้ำแม้ value ยาวเกิน index
 *   scope        office | school:<รหัสโรงเรียน>  (ใช้กรอง "เรื่อง" ของฝั่งโรงเรียน)
 */
CREATE TABLE IF NOT EXISTS \`doc_keywords\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`field\` varchar(20) COLLATE utf8mb4_bin NOT NULL,
  \`value\` varchar(1000) COLLATE utf8mb4_bin NOT NULL,
  \`value_hash\` char(64) COLLATE utf8mb4_bin NOT NULL,
  \`scope\` varchar(40) COLLATE utf8mb4_bin NOT NULL DEFAULT '',
  \`use_count\` int(11) NOT NULL DEFAULT 1,
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  \`last_used_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`field_hash_scope\` (\`field\`,\`value_hash\`,\`scope\`),
  KEY \`field_scope_last\` (\`field\`,\`scope\`,\`last_used_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`leave_requests\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`leave_no\` mediumtext DEFAULT NULL,
  \`user_id\` int(11) NOT NULL,
  \`leave_type\` mediumtext NOT NULL,
  \`date_from\` mediumtext DEFAULT NULL,
  \`date_to\` mediumtext DEFAULT NULL,
  \`days\` double DEFAULT 1,
  \`reason\` mediumtext DEFAULT NULL,
  \`address\` mediumtext DEFAULT NULL,
  \`phone\` mediumtext DEFAULT NULL,
  \`status\` varchar(255) NOT NULL DEFAULT 'pending',
  \`note\` mediumtext DEFAULT NULL,
  \`decided_by\` int(11) DEFAULT NULL,
  \`decided_at\` varchar(30) DEFAULT NULL,
  \`approval_level\` int(11) NOT NULL DEFAULT 0,
  \`approval_data\` varchar(8000) NOT NULL DEFAULT '[]',
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  \`writing_at\` mediumtext DEFAULT NULL,
  \`last_leave_from\` mediumtext DEFAULT NULL,
  \`last_leave_to\` mediumtext DEFAULT NULL,
  \`last_leave_days\` double DEFAULT NULL,
  \`attachment\` mediumtext DEFAULT NULL,
  \`delegate_to\` int(11) DEFAULT NULL,
  \`reviewed\` int(11) NOT NULL DEFAULT 0,
  \`reviewed_stats\` mediumtext DEFAULT NULL,
  \`cancel_status\` varchar(255) DEFAULT '',
  \`chosen_level1_id\` int(11) DEFAULT NULL,
  \`chosen_level2_id\` int(11) DEFAULT NULL,
  \`chosen_level3_id\` int(11) DEFAULT NULL,
  \`skip_level2\` int(11) NOT NULL DEFAULT 0,
  \`requester_snapshot\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`memos\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`doc_no\` mediumtext DEFAULT NULL,
  \`user_id\` int(11) NOT NULL,
  \`title\` mediumtext NOT NULL,
  \`content\` mediumtext DEFAULT NULL,
  \`date\` mediumtext DEFAULT NULL,
  \`status\` varchar(255) NOT NULL DEFAULT 'draft',
  \`attachment\` mediumtext DEFAULT NULL,
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  \`office\` mediumtext DEFAULT NULL,
  \`to_text\` mediumtext DEFAULT NULL,
  \`ref_files\` mediumtext DEFAULT NULL,
  \`enc_files\` mediumtext DEFAULT NULL,
  \`draft_file\` mediumtext DEFAULT NULL,
  \`send_to\` mediumtext DEFAULT NULL,
  \`urgency\` mediumtext DEFAULT NULL,
  \`approval_level\` int(11) NOT NULL DEFAULT 0,
  \`approval_data\` varchar(8000) NOT NULL DEFAULT '[]',
  \`approval_chain\` mediumtext DEFAULT NULL,
  \`decided_by\` int(11) DEFAULT NULL,
  \`decided_at\` varchar(30) DEFAULT NULL,
  \`note\` mediumtext DEFAULT NULL,
  \`revision_note\` mediumtext DEFAULT NULL,
  \`next_approver_id\` int(11) DEFAULT NULL,
  \`requester_snapshot\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`office_sections\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`key\` varchar(191) DEFAULT NULL,
  \`title\` mediumtext NOT NULL,
  \`content\` varchar(8000) NOT NULL DEFAULT '',
  \`sort\` int(11) DEFAULT 0,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`key\` (\`key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`rooms\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`name\` mediumtext NOT NULL,
  \`capacity\` int(11) DEFAULT 0,
  \`location\` mediumtext DEFAULT NULL,
  \`equipment\` mediumtext DEFAULT NULL,
  \`status\` varchar(255) DEFAULT 'available',
  \`notes\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`room_bookings\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`room_id\` int(11) NOT NULL,
  \`user_id\` int(11) NOT NULL,
  \`date\` mediumtext NOT NULL,
  \`date_to\` mediumtext DEFAULT NULL,
  \`start_time\` mediumtext DEFAULT NULL,
  \`end_time\` mediumtext DEFAULT NULL,
  \`topic\` mediumtext DEFAULT NULL,
  \`attendees\` int(11) DEFAULT 0,
  \`status\` varchar(255) NOT NULL DEFAULT 'pending',
  \`note\` mediumtext DEFAULT NULL,
  \`decided_by\` int(11) DEFAULT NULL,
  \`decided_at\` varchar(30) DEFAULT NULL,
  \`approval_level\` int(11) NOT NULL DEFAULT 0,
  \`approval_data\` varchar(8000) NOT NULL DEFAULT '[]',
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  \`booking_no\` mediumtext DEFAULT NULL,
  \`requester_snapshot\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`schools\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`code\` mediumtext DEFAULT NULL,
  \`name\` mediumtext NOT NULL,
  \`district\` mediumtext DEFAULT NULL,
  \`address\` mediumtext DEFAULT NULL,
  \`principal\` mediumtext DEFAULT NULL,
  \`phone\` mediumtext DEFAULT NULL,
  \`level\` mediumtext DEFAULT NULL,
  \`lat\` double DEFAULT NULL,
  \`lng\` double DEFAULT NULL,
  \`image\` mediumtext DEFAULT NULL,
  \`notes\` mediumtext DEFAULT NULL,
  \`disaster\` mediumtext DEFAULT NULL,
  \`group_name\` varchar(255) DEFAULT '',
  \`disaster_image\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`sessions\` (
  \`token\` varchar(191) NOT NULL,
  \`user_id\` int(11) NOT NULL,
  \`expires_at\` varchar(30) NOT NULL,
  PRIMARY KEY (\`token\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`settings\` (
  \`key\` varchar(191) NOT NULL,
  \`value\` varchar(8000) NOT NULL DEFAULT '',
  PRIMARY KEY (\`key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`time_records\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`user_id\` int(11) NOT NULL,
  \`date\` varchar(191) NOT NULL,
  \`clock_in\` mediumtext DEFAULT NULL,
  \`clock_out\` mediumtext DEFAULT NULL,
  \`note\` mediumtext DEFAULT NULL,
  \`clock_in_src\` mediumtext DEFAULT NULL,
  \`clock_out_src\` mediumtext DEFAULT NULL,
  \`work_site\` mediumtext DEFAULT NULL,
  \`ot_in\` mediumtext DEFAULT NULL,
  \`ot_out\` mediumtext DEFAULT NULL,
  \`ot_in_src\` mediumtext DEFAULT NULL,
  \`requester_snapshot\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`user_id\` (\`user_id\`,\`date\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`travel_requests\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`travel_no\` mediumtext DEFAULT NULL,
  \`user_id\` int(11) NOT NULL,
  \`title\` mediumtext NOT NULL,
  \`destination\` mediumtext DEFAULT NULL,
  \`date_from\` mediumtext DEFAULT NULL,
  \`date_to\` mediumtext DEFAULT NULL,
  \`days\` int(11) DEFAULT 1,
  \`vehicle_id\` int(11) DEFAULT NULL,
  \`budget\` double DEFAULT 0,
  \`detail\` mediumtext DEFAULT NULL,
  \`status\` varchar(255) NOT NULL DEFAULT 'pending',
  \`note\` mediumtext DEFAULT NULL,
  \`decided_by\` int(11) DEFAULT NULL,
  \`decided_at\` varchar(30) DEFAULT NULL,
  \`approval_level\` int(11) NOT NULL DEFAULT 0,
  \`approval_data\` varchar(8000) NOT NULL DEFAULT '[]',
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  \`form_data\` varchar(8000) DEFAULT '{}',
  -- ผู้อนุมัติขั้นสุดท้ายที่ "ผู้บังคับบัญชาขั้นต้น" เลือกเองตอนกดควรอนุญาต (ผู้ใช้สั่ง 26 พ.ย. 2569)
  --   NULL = ใช้ผู้อนุมัติตามสายที่ตั้งไว้ในหน้า ⊛ กำหนดผู้อนุมัติไปราชการ
  \`final_approver_id\` int(11) DEFAULT NULL,
  -- ผู้บังคับบัญชาขั้นต้นที่ "ผู้ตรวจสอบ" เลือกเองตอนกดตรวจสอบ (สายสถานศึกษา · ผู้ใช้สั่ง 26 พ.ย. 2569)
  \`chosen_supervisor_id\` int(11) DEFAULT NULL,
  -- "ส่งกลับเพื่อแก้ไข" (ผู้ใช้สั่ง 26 พ.ย. 2569) — status='returned' + เหตุผลให้แก้
  -- ⚠️ ต้องระบุ COLLATE utf8mb4_bin เอง ไม่งั้นบนฐานที่ตารางเป็น latin1 ข้อความไทยจะกลายเป็น "?"
  \`revision_note\` mediumtext COLLATE utf8mb4_bin DEFAULT NULL,
  \`returned_at\` varchar(30) DEFAULT NULL,
  \`returned_by\` int(11) DEFAULT NULL,
  \`requester_snapshot\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`user_leave_balances\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`user_id\` int(11) NOT NULL,
  \`year\` int(11) NOT NULL,
  \`vacation_accumulated\` double NOT NULL DEFAULT 0,
  \`vacation_annual\` double NOT NULL DEFAULT 0,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`user_id\` (\`user_id\`,\`year\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`vehicles\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`name\` mediumtext NOT NULL,
  \`plate\` mediumtext DEFAULT NULL,
  \`type\` mediumtext DEFAULT NULL,
  \`capacity\` int(11) DEFAULT 0,
  \`status\` varchar(255) DEFAULT 'available',
  \`notes\` mediumtext DEFAULT NULL,
  \`photo\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`vehicle_bookings\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`vehicle_id\` int(11) NOT NULL,
  \`user_id\` int(11) NOT NULL,
  \`date\` mediumtext NOT NULL,
  \`start_time\` mediumtext DEFAULT NULL,
  \`end_time\` mediumtext DEFAULT NULL,
  \`purpose\` mediumtext DEFAULT NULL,
  \`destination\` mediumtext DEFAULT NULL,
  \`passengers\` mediumtext DEFAULT NULL,
  \`status\` varchar(255) NOT NULL DEFAULT 'pending',
  \`note\` mediumtext DEFAULT NULL,
  \`decided_by\` int(11) DEFAULT NULL,
  \`decided_at\` varchar(30) DEFAULT NULL,
  \`approval_level\` int(11) NOT NULL DEFAULT 0,
  \`approval_data\` varchar(8000) NOT NULL DEFAULT '[]',
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  \`date_to\` mediumtext DEFAULT NULL,
  \`total_days\` int(11) NOT NULL DEFAULT 1,
  \`passenger_count\` int(11) NOT NULL DEFAULT 0,
  \`controller\` mediumtext DEFAULT NULL,
  \`fuel_choice\` mediumtext DEFAULT NULL,
  \`fuel_project\` mediumtext DEFAULT NULL,
  \`fuel_activity\` mediumtext DEFAULT NULL,
  \`fuel_amount\` double NOT NULL DEFAULT 0,
  \`self_drive\` int(11) NOT NULL DEFAULT 0,
  \`driver_name\` mediumtext DEFAULT NULL,
  \`driver_change_note\` mediumtext DEFAULT NULL,
  \`booking_no\` mediumtext DEFAULT NULL,
  \`cancel_status\` varchar(255) COLLATE utf8mb4_bin DEFAULT '',
  \`requester_snapshot\` mediumtext DEFAULT NULL,
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`holidays\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`date\` varchar(10) COLLATE utf8mb4_bin NOT NULL,
  \`name\` varchar(255) COLLATE utf8mb4_bin NOT NULL,
  \`created_by\` int(11) DEFAULT NULL,
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`holiday_date\` (\`date\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS \`vehicle_notices\` (
  \`id\` int(11) NOT NULL AUTO_INCREMENT,
  \`booking_id\` int(11) DEFAULT NULL,
  \`user_id\` int(11) NOT NULL,
  \`type\` varchar(255) NOT NULL DEFAULT 'edit',
  \`text\` mediumtext NOT NULL,
  \`read\` int(11) NOT NULL DEFAULT 0,
  \`created_at\` varchar(30) NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
`;

// ── Migrations ──────────────────────────────────────────────────────────────
// คอลัมน์ที่ฐานข้อมูลเดิมมี แต่ DDL ไม่ได้ประกาศ (บางส่วนเคยถูกสร้างจาก
// การรันระบบจริงนอกซอร์ส) — ต้องอยู่ในรายการนี้ มิฉะนั้น MySQL ที่ติดตั้งใหม่จะ query ไม่ผ่าน
const COLUMN_MIGRATIONS = [
  ['users', 'first_name', "first_name VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['users', 'last_name', "last_name VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['users', 'nickname', "nickname VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['users', 'birth_date', "birth_date VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['users', 'blood_type', "blood_type VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['users', 'academic_rank', "academic_rank VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['users', 'highest_education', "highest_education VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['users', 'staff_no', "staff_no VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['users', 'telegram_token', "telegram_token VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['users', 'telegram_chat_id', "telegram_chat_id VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['users', 'can_approve', "can_approve INT NOT NULL DEFAULT 0"],
  ['users', 'school_code', "school_code VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT ''"],
  ['users', 'user_group', "user_group VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT 'office'"],
  ['users', 'workplace_secondary', "workplace_secondary VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT '[]'"],
  ['users', 'current_school', "current_school VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT ''"],
  ['schools', 'disaster', "disaster VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['schools', 'disaster_image', "disaster_image VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['vehicles', 'photo', "photo VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['vehicle_bookings', 'approval_level', "approval_level INT NOT NULL DEFAULT 0"],
  ['vehicle_bookings', 'approval_data', "approval_data VARCHAR(1000) COLLATE utf8mb4_bin NOT NULL DEFAULT '[]'"],
  ['vehicle_bookings', 'date_to', "date_to VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['vehicle_bookings', 'total_days', "total_days INT NOT NULL DEFAULT 1"],
  ['vehicle_bookings', 'passenger_count', "passenger_count INT NOT NULL DEFAULT 0"],
  ['vehicle_bookings', 'controller', "controller VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['vehicle_bookings', 'fuel_choice', "fuel_choice VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['vehicle_bookings', 'fuel_project', "fuel_project VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['vehicle_bookings', 'fuel_activity', "fuel_activity VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['vehicle_bookings', 'fuel_amount', "fuel_amount DOUBLE NOT NULL DEFAULT 0"],
  ['vehicle_bookings', 'self_drive', "self_drive INT NOT NULL DEFAULT 0"],
  ['vehicle_bookings', 'driver_name', "driver_name VARCHAR(2000) COLLATE utf8mb4_bin"],
  // กรณีเปลี่ยนแปลงพนักงานขับรถ (ชื่อพนักงานขับรถ + เหตุผลที่เปลี่ยน) — ผู้ใช้สั่ง 23 ธ.ค. 2569
  ['vehicle_bookings', 'driver_change_note', 'driver_change_note MEDIUMTEXT COLLATE utf8mb4_bin'],
  ['vehicle_bookings', 'booking_no', "booking_no VARCHAR(2000) COLLATE utf8mb4_bin"],
  // ขอยกเลิกการจองยานพาหนะ (ผู้ใช้สั่ง 11 ธ.ค. 2569) — '' | 'cancel_requested'
  ['vehicle_bookings', 'cancel_status', "cancel_status VARCHAR(255) COLLATE utf8mb4_bin DEFAULT ''"],
  // snapshot ตัวตนผู้ขอ ณ เวลาที่ยื่น — เปลี่ยนชื่อ/ตำแหน่ง/ลายเซ็น หรือลบเจ้าหน้าที่ภายหลัง เอกสารเก่าต้องไม่เปลี่ยน
  ['vehicle_bookings', 'requester_snapshot', 'requester_snapshot MEDIUMTEXT COLLATE utf8mb4_bin'],
  ['room_bookings', 'requester_snapshot', 'requester_snapshot MEDIUMTEXT COLLATE utf8mb4_bin'],
  ['room_bookings', 'approval_level', "approval_level INT NOT NULL DEFAULT 0"],
  ['room_bookings', 'approval_data', "approval_data VARCHAR(1000) COLLATE utf8mb4_bin NOT NULL DEFAULT '[]'"],
  ['room_bookings', 'booking_no', "booking_no VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['room_bookings', 'date_to', "date_to VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['travel_requests', 'approval_level', "approval_level INT NOT NULL DEFAULT 0"],
  ['travel_requests', 'approval_data', "approval_data VARCHAR(1000) COLLATE utf8mb4_bin NOT NULL DEFAULT '[]'"],
  ['travel_requests', 'form_data', "form_data VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT '{}'"],
  ['travel_requests', 'final_approver_id', 'final_approver_id INT DEFAULT NULL'],
  ['travel_requests', 'chosen_supervisor_id', 'chosen_supervisor_id INT DEFAULT NULL'],
  ['travel_requests', 'revision_note', 'revision_note MEDIUMTEXT COLLATE utf8mb4_bin'],
  ['travel_requests', 'returned_at', 'returned_at VARCHAR(30)'],
  ['travel_requests', 'returned_by', 'returned_by INT DEFAULT NULL'],
  ['travel_requests', 'requester_snapshot', 'requester_snapshot MEDIUMTEXT COLLATE utf8mb4_bin'],
  ['leave_requests', 'requester_snapshot', 'requester_snapshot MEDIUMTEXT COLLATE utf8mb4_bin'],
  ['leave_requests', 'approval_level', "approval_level INT NOT NULL DEFAULT 0"],
  ['leave_requests', 'approval_data', "approval_data VARCHAR(1000) COLLATE utf8mb4_bin NOT NULL DEFAULT '[]'"],
  ['leave_requests', 'writing_at', "writing_at VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['leave_requests', 'last_leave_from', "last_leave_from VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['leave_requests', 'last_leave_to', "last_leave_to VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['leave_requests', 'last_leave_days', "last_leave_days INT"],
  ['leave_requests', 'attachment', "attachment VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['leave_requests', 'delegate_to', "delegate_to INT"],
  ['leave_requests', 'reviewed', "reviewed INT NOT NULL DEFAULT 0"],
  ['leave_requests', 'reviewed_stats', "reviewed_stats VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['leave_requests', 'cancel_status', "cancel_status VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT ''"],
  ['leave_requests', 'chosen_level1_id', 'chosen_level1_id INT DEFAULT NULL'],
  ['leave_requests', 'chosen_level2_id', 'chosen_level2_id INT DEFAULT NULL'],
  ['leave_requests', 'chosen_level3_id', 'chosen_level3_id INT DEFAULT NULL'],
  // ข้ามผู้อนุมัติขั้นต้น (ใช้กับคำขอลาพักผ่อน) → ส่งจากผู้ตรวจสอบไปยังผู้อนุมัติขั้นสุดท้ายเลย
  ['leave_requests', 'skip_level2', 'skip_level2 INT NOT NULL DEFAULT 0'],
  ['documents', 'reg_no', "reg_no VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  // วันที่ออกเลขหนังสือของหน่วยงานต้นเรื่อง (แยกจาก date = วันที่รับ) — ISO YYYY-MM-DD
  ['documents', 'letter_date', "letter_date VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  // ชื่อที่ตั้งเองของแต่ละไฟล์แนบ (JSON array เรียงตามลำดับ index ของ file) — ใส่ไม่บังคับ
  //
  // ⚠️ ต้องเป็น TEXT ไม่ใช่ VARCHAR: ตาราง documents มีคอลัมน์ยาว ๆ อยู่แล้วมาก
  //    ถ้าใช้ VARCHAR(8000) utf8mb4 = 32,000 ไบต์ จะเกินขนาดแถวสูงสุด 65,535
  //    (ER_TOO_BIG_ROWSIZE) — ส่วน TEXT ไม่ถูกนับในขนาดแถว จึงเพิ่มได้
  // ⚠️ ต้องระบุ COLLATE เอง ไม่งั้นบนฐานที่ตารางยังเป็น latin1 ชื่อไฟล์ภาษาไทยจะกลายเป็น "?"
  //    (เจอจริงบน production 3 ธ.ค. 2569 — ดู fixFileNamesCharset())
  ['documents', 'file_names', "file_names TEXT COLLATE utf8mb4_bin"],
  ['documents', 'workgroup', "workgroup VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'is_registered', "is_registered INT DEFAULT 0"],
  /*
   * ใบส่งต่อภายใน = หนังสือที่สร้างจากหน้าต่าง "✉ ส่งไปรณีย์ภายในเขต" เพื่อกระจายหนังสือ
   * ให้เจ้าหน้าที่/กลุ่มงาน (ไม่ใช่หนังสือที่ได้รับจากหน่วยงานภายนอก)
   *   ผู้ใช้สั่ง 3 ธ.ค. 2569: "ไม่แสดงใบส่งต่อภายใน" ในรายการหนังสือรับของเจ้าหน้าที่ สพป.
   *   (เดิมเห็นซ้ำกับหนังสือต้นฉบับเมื่อเปิดให้เห็นของทุกกลุ่มงาน)
   */
  ['documents', 'is_dispatch', 'is_dispatch INT DEFAULT 0'],
  ['documents', 'body_text', "body_text VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'priority', "priority VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"normal\""],
  ['documents', 'cert_status', "cert_status VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"กำลังดำเนินการ\""],
  ['documents', 'person_name', "person_name VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'person_school', "person_school VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'honor_signer', "honor_signer VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'honor_template', "honor_template VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'honor_saved_file', "honor_saved_file VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'requester', "requester VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'cert_position', "cert_position VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'owner_group', "owner_group VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'order_registrar', "order_registrar VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'officer', "officer VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['documents', 'school_code', "school_code VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT ''"],
  // ส่งกลับเพื่อแก้ไข (หนังสือจากสถานศึกษา → สพป.)
  // ⚠️ revision_note ใช้ MEDIUMTEXT ไม่ใช่ VARCHAR
  //   ตาราง documents มีคอลัมน์กว้าง ๆ อยู่แล้วหลายตัว
  //   VARCHAR(8000) utf8mb4 = 32,000 ไบต์ → รวมแล้วเกินลิมิตแถว 65,535 (ER_TOO_BIG_ROWSIZE)
  ['documents', 'status', "status VARCHAR(255) COLLATE utf8mb4_bin NOT NULL DEFAULT 'received'"],
  ['documents', 'revision_note', "revision_note MEDIUMTEXT COLLATE utf8mb4_bin"],
  ['documents', 'returned_at', "returned_at VARCHAR(200) COLLATE utf8mb4_bin"],
  ['documents', 'returned_by', "returned_by INT DEFAULT NULL"],
  // หนังสือลับ: is_secret = 1 → ผู้รับต้องกรอกรหัสที่ผู้ส่งกำหนดก่อนเปิดหนังสือ
  // เก็บเฉพาะ hash (bcrypt) ของรหัส ไม่เก็บรหัสจริง
  ['documents', 'is_secret', "is_secret INT NOT NULL DEFAULT 0"],
  ['documents', 'secret_code_hash', "secret_code_hash VARCHAR(255) COLLATE utf8mb4_bin DEFAULT NULL"],
  ['document_staff', 'doc_prefix', "doc_prefix VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT ''"],
  ['document_recipients', 'as_school', "as_school VARCHAR(1000) COLLATE utf8mb4_bin DEFAULT \"\""],
  ['time_records', 'clock_in_src', "clock_in_src VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['time_records', 'clock_out_src', "clock_out_src VARCHAR(2000) COLLATE utf8mb4_bin"],
  // สถานที่ทำงานที่แก้ไขเองจากหน้าต่าง ✎ แก้ไขเวลาลงเวลา (ว่าง = ใช้ชื่อจากพิกัด GPS ใน clock_in_src)
  ['time_records', 'work_site', 'work_site MEDIUMTEXT COLLATE utf8mb4_bin'],
  ['time_records', 'ot_in', "ot_in VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['time_records', 'ot_out', "ot_out VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['time_records', 'ot_in_src', "ot_in_src VARCHAR(2000) COLLATE utf8mb4_bin"],
  // snapshot ตัวตนเจ้าหน้าที่ ณ วันลงเวลา — ลบเจ้าหน้าที่ภายหลัง ประวัติยังแสดงชื่อ/ตำแหน่งเดิม
  ['time_records', 'requester_snapshot', 'requester_snapshot MEDIUMTEXT COLLATE utf8mb4_bin'],
  ['disasters', 'requester_snapshot', 'requester_snapshot MEDIUMTEXT COLLATE utf8mb4_bin'],
  ['memos', 'office', "office VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['memos', 'urgency', "urgency VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['memos', 'to_text', "to_text VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['memos', 'ref_files', "ref_files MEDIUMTEXT COLLATE utf8mb4_bin"],
  ['memos', 'enc_files', "enc_files MEDIUMTEXT COLLATE utf8mb4_bin"],
  ['memos', 'draft_file', "draft_file MEDIUMTEXT COLLATE utf8mb4_bin"],
  ['memos', 'send_to', "send_to VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['memos', 'approval_level', "approval_level INT NOT NULL DEFAULT 0"],
  ['memos', 'approval_data', "approval_data VARCHAR(1000) COLLATE utf8mb4_bin NOT NULL DEFAULT '[]'"],
  ['memos', 'approval_chain', "approval_chain VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['memos', 'decided_by', "decided_by INT"],
  ['memos', 'decided_at', "decided_at VARCHAR(30) NOT NULL"],
  ['memos', 'note', "`note` VARCHAR(2000) COLLATE utf8mb4_bin"],
  ['memos', 'revision_note', "revision_note MEDIUMTEXT COLLATE utf8mb4_bin"],
  ['memos', 'next_approver_id', "next_approver_id INT"],
  ['memos', 'requester_snapshot', 'requester_snapshot MEDIUMTEXT COLLATE utf8mb4_bin']
];

/**
 * เพิ่มคอลัมน์ถ้ายังไม่มี
 * ใช้ information_schema เพื่อเช็ค (MariaDB ไม่มี ALTER TABLE ADD COLUMN IF NOT EXISTS)
 *
 * นิยามคอลัมน์ใน COLUMN_MIGRATIONS เป็นชนิด MariaDB เต็มรูปแบบแล้ว
 * เช่น "note VARCHAR(2000) COLLATE utf8mb4_bin" หรือ "approved_at VARCHAR(30) NOT NULL"
 */
async function ensureColumn(table, col, ddl) {
  const cols = await db.columns(table);
  if (!cols.some((c) => c.name === col)) {
    await db.exec(`ALTER TABLE \`${table}\` ADD COLUMN ${ddl}`);
    console.log(`[migrate] เพิ่มคอลัมน์ ${table}.${col}`);
    return true;
  }
  return false;
}

/**
 * ย้าย "สถานศึกษาปลายทาง" ของหนังสือที่มีอยู่แล้ว → document_school_targets
 *
 * ทำไมต้องมี
 * ──────────
 * เดิมรู้ว่าโรงเรียนไหนได้รับหนังสือ จากแถวผู้รับ (document_recipients.as_school)
 * และจากข้อความช่อง "ถึง" (to_org ขึ้นต้นด้วยรหัสโรงเรียน)
 * แถวผู้รับผูกกับผู้ใช้ → ลบผู้ใช้ออก หลักฐานนั้นหายทันที
 * ตารางใหม่จึงเก็บถาวร และฟังก์ชันนี้เติมย้อนหลังให้หนังสือเก่า
 *
 * หลักฐานที่ใช้ (เรียงตามความน่าเชื่อถือ)
 *   1. document_recipients.as_school — บันทึกไว้ตอนส่งว่า "รับในฐานะโรงเรียนไหน"
 *   2. รหัสโรงเรียนที่ปรากฏในช่อง "ถึง" (เช่น "54020071 โรงเรียน...") — เฉพาะรหัสที่มีจริงใน schools
 *
 * ⚠️ หนังสือที่ส่งแบบ "ทุกโรงเรียน/กลุ่มโรงเรียน" และมีผู้รับเพียงคนเดียวซึ่งถูกลบไปแล้ว
 *    จะกู้คืนไม่ได้ (ไม่มีหลักฐานเหลือ) — ตั้งแต่ตอนนี้เป็นต้นไปไม่เกิดซ้ำ เพราะบันทึกตอนส่ง
 */
async function backfillDocumentSchoolTargets() {
  try {
    await db.exec(`
      INSERT IGNORE INTO document_school_targets (document_id, school_code)
      SELECT DISTINCT dr.document_id, dr.as_school
      FROM document_recipients dr
      WHERE dr.as_school IS NOT NULL AND dr.as_school <> ''
    `);

    const known = new Set(
      (await db.prepare('SELECT code FROM schools').all()).map((s) => String(s.code || '').trim())
    );
    if (!known.size) return;

    const pending = await db
      .prepare(
        `SELECT d.id, d.to_org FROM documents d
         WHERE d.sender_type IN ('office','school_to_school') AND d.to_org <> ''
           AND NOT EXISTS (SELECT 1 FROM document_school_targets t WHERE t.document_id = d.id)`
      )
      .all();
    if (!pending.length) return;

    const ins = db.prepare(
      'INSERT IGNORE INTO document_school_targets (document_id, school_code) VALUES (?,?)'
    );
    let added = 0;
    for (const d of pending) {
      const codes = new Set(
        (String(d.to_org).match(/\d{7,8}/g) || []).filter((c) => known.has(c))
      );
      for (const c of codes) {
        await ins.run(d.id, c);
        added++;
      }
    }
    if (added) console.log(`[migrate] ผูกสถานศึกษาปลายทางของหนังสือเก่า ${added} รายการ`);
  } catch (e) {
    // เติมย้อนหลังไม่สำเร็จไม่ควรทำให้ระบบบูตไม่ขึ้น — รอบถัดไปลองใหม่
    console.error('[migrate] เติมสถานศึกษาปลายทางของหนังสือเก่าไม่สำเร็จ:', e.message);
  }
}

/**
 * เติม `school_code` ให้บัญชีสถานศึกษาและหนังสือที่ลงทะเบียนไว้ก่อนแก้บั๊ก
 *
 * ทำไมต้องมี
 * ──────────
 * เดิม regex ที่ดึง 8 หลักจาก workplace เขียนผิดเป็น /^d{8}/ (ขาด backslash)
 * → บัญชีสถานศึกษาที่สมัคร/ถูกแก้ไขในช่วงนั้นได้ school_code = ''
 * → หนังสือที่บัญชีนั้นลงทะเบียนก็ได้ school_code = '' ตามไปด้วย
 * → ทะเบียนหนังสือส่งของโรงเรียน (กรองด้วยรหัสโรงเรียน) ไม่แสดงรายการเหล่านั้นเลย
 *
 * รันซ้ำได้ทุกครั้งที่บูต (UPDATE เฉพาะแถวที่ยังว่าง) — ไม่แตะแถวที่ตั้งรหัสไว้แล้ว
 */
async function backfillSchoolCodes() {
  try {
    const u = await db
      .prepare(
        `UPDATE users SET school_code = LEFT(TRIM(workplace), 8)
         WHERE user_group = 'school'
           AND (school_code IS NULL OR TRIM(school_code) = '')
           AND TRIM(workplace) REGEXP '^[0-9]{8}'`
      )
      .run();
    if (u && u.changes) console.log(`[migrate] เติมรหัสสถานศึกษาให้บัญชี ${u.changes} ราย`);

    // หนังสือ: เอารหัสจากผู้สร้าง (created_by ไม่มี FK → ยังอ้างถึงได้แม้บัญชีถูกลบ)
    const d = await db
      .prepare(
        `UPDATE documents d
           JOIN users u ON u.id = d.created_by
            SET d.school_code = u.school_code
          WHERE (d.school_code IS NULL OR TRIM(d.school_code) = '')
            AND u.user_group = 'school'
            AND u.school_code IS NOT NULL AND TRIM(u.school_code) <> ''`
      )
      .run();
    if (d && d.changes) console.log(`[migrate] เติมรหัสสถานศึกษาให้หนังสือ ${d.changes} ฉบับ`);

    /*
     * ทางสุดท้าย: ผู้สร้างถูกลบออกจากระบบไปแล้ว (created_by ชี้ไปที่ id ที่ไม่มีอยู่)
     * → กู้จากช่อง "จาก" ซึ่งระบบกรอกให้อัตโนมัติเป็น "รหัสโรงเรียน + ชื่อโรงเรียน"
     *   (ดู DocumentsOutgoingFormModal.vue: from_org = current_school || workplace)
     *   เฉพาะหนังสือที่มาจากฝั่งสถานศึกษาเท่านั้น — หนังสือของสำนักงานเขต
     *   มี from_org = "สพป.แพร่ เขต 2" (ไม่มีตัวเลข) จึงไม่ถูกแตะ
     */
    const f = await db
      .prepare(
        `UPDATE documents SET school_code = LEFT(TRIM(from_org), 8)
          WHERE (school_code IS NULL OR TRIM(school_code) = '')
            AND sender_type IN ('registered','school','school_to_school')
            AND TRIM(from_org) REGEXP '^[0-9]{8}'`
      )
      .run();
    if (f && f.changes) console.log(`[migrate] เติมรหัสสถานศึกษาให้หนังสือ (จากช่อง "จาก") ${f.changes} ฉบับ`);
  } catch (e) {
    // เติมย้อนหลังไม่สำเร็จไม่ควรทำให้ระบบบูตไม่ขึ้น — รอบถัดไปลองใหม่
    console.error('[migrate] เติมรหัสสถานศึกษาไม่สำเร็จ:', e.message);
  }
}

async function migrate() {
  for (const [table, col, ddl] of COLUMN_MIGRATIONS) {
    await ensureColumn(table, col, ddl);
  }

  // ผูก "สถานศึกษาปลายทาง" ของหนังสือเก่าเข้าตารางถาวร (รันซ้ำได้ ไม่สร้างแถวซ้ำ)
  await backfillDocumentSchoolTargets();

  // เติมรหัสโรงเรียนที่หายไปเพราะบั๊ก regex (ต้องรันหลัง COLUMN_MIGRATIONS)
  await backfillSchoolCodes();

  /*
   * แก้ไข charset ของคอลัมน์ revision_note ที่สร้างไว้ก่อนหน้านี้
   * (บน production ที่ติดตั้งก่อนการแก้ไขนี้ collation อาจไม่ใช่ utf8mb4_bin)
   * ทำเฉพาะเมื่อคอลัมน์มีอยู่แล้วและ collation ไม่ตรง → ปลอดภัย รันซ้ำได้
   *
   * ⚠️ เคยเจอจริง 26 พ.ย. 2569: travel_requests.revision_note ถูกสร้างเป็น latin1
   *    (เพราะตารางเดิมบน production ไม่ได้ตั้ง default charset) → ข้อความไทยที่ส่งกลับ
   *    เพื่อแก้ไขถูกแทนด้วย "?" ทั้งหมด อ่านไม่ออก
   */
  async function fixRevisionNoteCharset() {
    for (const table of ['documents', 'travel_requests']) {
      const col = await db.prepare(`
        SELECT COLLATION_NAME
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'revision_note'
      `).get(table);
      if (col && col.COLLATION_NAME !== 'utf8mb4_bin') {
        await db.exec(`ALTER TABLE \`${table}\` MODIFY COLUMN \`revision_note\` MEDIUMTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`);
        console.log(`[migrate] แก้ไข ${table}.revision_note COLLATE → utf8mb4_bin`);
      }
    }
  }
  await fixRevisionNoteCharset();

  /*
   * ชื่อไฟล์แนบของหนังสือราชการ (documents.file_names) ต้องเป็น utf8mb4
   *
   * ⚠️ เคยเจอจริง 3 ธ.ค. 2569: production แสดงชื่อไฟล์แนบเป็น "?????????"
   *    เพราะคอลัมน์ถูกเพิ่มตอนตารางยังเป็น latin1 (ตอนนั้นยังไม่ได้ตั้ง COLLATE)
   *    → ข้อความไทยถูกแทนด้วย "?" ตั้งแต่ตอนบันทึก (กู้คืนไม่ได้)
   *    คอลัมน์ใหม่จาก COLUMN_MIGRATIONS จึงต้องระบุ COLLATE เอง และตัวนี้แก้ของเดิม
   */
  async function fixFileNamesCharset() {
    const col = await db.prepare(`
      SELECT COLLATION_NAME, DATA_TYPE
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'documents' AND COLUMN_NAME = 'file_names'
    `).get();
    if (col && col.COLLATION_NAME !== 'utf8mb4_bin') {
      await db.exec('ALTER TABLE `documents` MODIFY COLUMN `file_names` TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin');
      console.log('[migrate] แก้ไข documents.file_names COLLATE → utf8mb4_bin');
    }
  }
  await fixFileNamesCharset();

  /*
   * เติมธง "ใบส่งต่อภายใน" ให้หนังสือเก่าที่สร้างจากหน้าต่าง "ส่งไปรณีย์ภายในเขต"
   *   เงื่อนไข: หนังสือส่งของฝั่งสำนักงาน · ไม่มีเลขที่หนังสือ · ยังไม่ลงทะเบียน ·
   *            ถึง "กลุ่ม:…" หรือ "ทุกคน…" (การกระจายให้เจ้าหน้าที่ภายใน)
   *   รันซ้ำได้ — แถวที่ตั้งธงแล้วจะไม่ถูกแตะ (WHERE is_dispatch = 0)
   */
  async function backfillDispatchFlag() {
    try {
      const r = await db.prepare(`UPDATE documents SET is_dispatch = 1
        WHERE COALESCE(is_dispatch, 0) = 0
          AND doc_type = 'outgoing'
          AND sender_type = 'office'
          AND TRIM(COALESCE(doc_no, '')) = ''
          AND COALESCE(is_registered, 0) = 0
          AND (to_org LIKE 'กลุ่ม:%' OR to_org LIKE 'ทุกคน%')`).run();
      const n = Number(r && (r.changes || r.affectedRows)) || 0;
      if (n) console.log(`[migrate] ตั้งธงใบส่งต่อภายใน (is_dispatch) ${n} รายการ`);
    } catch (e) {
      console.error('[migrate] ตั้งธงใบส่งต่อภายในไม่สำเร็จ:', e.message);
    }
  }
  await backfillDispatchFlag();

  /*
   * เติมเลขที่หนังสือ/เลขหนังสือรับของต้นฉบับให้ "ใบส่งต่อภายใน" ที่ยังว่าง
   *
   * ⚠️ ผู้ใช้แจ้ง 3 ธ.ค. 2569: กลุ่มนิเทศฯ ไม่เห็นเลขรับ 15879 ในรายการหนังสือรับ
   *    เพราะใบส่งต่อ (ที่สร้างจากหน้าส่งไปรณีย์) ไม่มีเลขรับของต้นฉบับ
   *    → จับคู่ด้วย "เรื่องเดียวกัน + วันที่ใกล้กัน (±3 วัน)" และต้องเจอเพียงรายการเดียว
   *      (ไม่ชัดเจน = ข้าม เพื่อไม่ให้เลขไปผิดฉบับ) · รันซ้ำได้ (เฉพาะที่ reg_no ว่าง)
   */
  async function backfillDispatchNumbers() {
    try {
      const rows = await db.prepare(`SELECT id, title, date FROM documents
        WHERE COALESCE(is_dispatch, 0) = 1 AND TRIM(COALESCE(reg_no, '')) = ''`).all();
      let n = 0;
      for (const r of rows) {
        const src = await db.prepare(`SELECT reg_no, doc_no FROM documents
          WHERE COALESCE(is_dispatch, 0) = 0
            AND COALESCE(is_registered, 0) = 1
            AND TRIM(COALESCE(reg_no, '')) <> ''
            AND TRIM(COALESCE(title, '')) = TRIM(?)
            AND ABS(DATEDIFF(date, ?)) <= 3
          LIMIT 2`).all(r.title, r.date);
        if (!Array.isArray(src) || src.length !== 1) continue; // ไม่ชัดเจน → ข้าม
        await db.prepare(`UPDATE documents
          SET reg_no = ?,
              doc_no = CASE WHEN TRIM(COALESCE(doc_no, '')) = '' THEN ? ELSE doc_no END
          WHERE id = ?`).run(src[0].reg_no, src[0].doc_no || '', r.id);
        n += 1;
      }
      if (n) console.log(`[migrate] เติมเลขรับให้ใบส่งต่อภายใน ${n} รายการ`);
    } catch (e) {
      console.error('[migrate] เติมเลขรับให้ใบส่งต่อไม่สำเร็จ:', e.message);
    }
  }
  await backfillDispatchNumbers();

  /*
   * หนังสือของโรงเรียนที่ "ไม่มีผู้รับเลย" → ให้เจ้าหน้าที่สารบัญเขตปัจจุบันเป็นผู้รับ
   *
   * ทำไม: ป้าย "ทะเบียนหนังสือรับ" เคยขึ้น 1 แต่ในกล่องรับไม่มีใบนั้น (ผู้ใช้ถาม 9 ธ.ค. 2569)
   *   เพราะหนังสือถูกส่งมาตอนที่ยังไม่มีสารบัญเขต (หรือผู้รับถูกลบไปแล้ว) → ไม่มีแถวใน
   *   document_recipients → ไม่มีใครเห็น/ลงทะเบียนได้
   *   · เติมเฉพาะใบที่ "ไม่มีผู้รับเลย" (ไม่ทับ/ไม่เพิ่มให้ใบที่มีผู้รับแล้ว)
   *   · ถ้ายังไม่มีสารบัญเขตเลย = ข้าม (ไม่รู้จะให้ใคร)
   *   · รันซ้ำได้ (NOT EXISTS)
   */
  async function backfillOrphanSchoolRecipients() {
    try {
      const clerks = (await db.prepare("SELECT user_id FROM document_staff WHERE staff_type = 'office'").all())
        .map((r) => Number(r.user_id)).filter(Boolean);
      if (!clerks.length) return;
      const orphans = await db.prepare(`SELECT d.id FROM documents d
        WHERE d.sender_type = 'school'
          AND NOT EXISTS (SELECT 1 FROM document_recipients r WHERE r.document_id = d.id)`).all();
      let n = 0;
      for (const o of orphans) {
        for (const uid of clerks) {
          await db.prepare(`INSERT INTO document_recipients (document_id, user_id)
            SELECT ?, ? FROM DUAL
            WHERE NOT EXISTS (SELECT 1 FROM document_recipients r WHERE r.document_id = ? AND r.user_id = ?)`)
            .run(o.id, uid, o.id, uid);
        }
        n += 1;
      }
      if (n) console.log(`[migrate] เติมผู้รับให้หนังสือโรงเรียนที่ไม่มีผู้รับ ${n} ฉบับ`);
    } catch (e) {
      console.error('[migrate] เติมผู้รับหนังสือโรงเรียนไม่สำเร็จ:', e.message);
    }
  }
  await backfillOrphanSchoolRecipients();

  /*
   * memos.revision_note: VARCHAR(2000) → MEDIUMTEXT
   *
   * ผู้ใช้ขอให้ "สิ่งที่ให้แก้ไข" มีไฮไลท์สีได้ → เก็บเป็น HTML (<span style="...">)
   * ซึ่งยาวกว่าเดิมมาก (ไฮไลท์แต่ละช่วงกินหลายสิบตัวอักษร)
   * VARCHAR(2000) อาจตัดข้อความทิ้ง → ขยายเป็น MEDIUMTEXT (เหมือน documents.revision_note)
   * รันซ้ำได้ (เช็ค DATA_TYPE ก่อน)
   */
  async function widenMemoRevisionNote() {
    const col = await db.prepare(`
      SELECT DATA_TYPE
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'memos' AND COLUMN_NAME = 'revision_note'
    `).get();
    if (col && String(col.DATA_TYPE).toLowerCase() !== 'mediumtext') {
      await db.exec('ALTER TABLE `memos` MODIFY COLUMN `revision_note` MEDIUMTEXT COLLATE utf8mb4_bin');
      console.log('[migrate] memos.revision_note → MEDIUMTEXT (รองรับข้อความไฮไลท์สี)');
    }
  }
  await widenMemoRevisionNote();

  /*
   * leave_requests.days: int → double
   *
   * ผู้ใช้ขอให้ลาครึ่งวันได้ (0.5 วัน) แต่คอลัมน์เดิมเป็น int(11)
   * → 0.5 ถูกปัดเป็น 0 หรือ 1 ทำให้ยอดวันลาที่หักไม่ตรงกับที่ขอ
   * ใช้ double (ไม่ใช่ decimal) เพราะ mysql2 คืนค่าเป็น number ตรง ๆ
   * → หน้าเว็บแสดง 1 หรือ 0.5 ได้สวย ไม่ต้องจัดรูปแบบ
   * รันซ้ำได้ (เช็ค DATA_TYPE ก่อน)
   */
  async function widenLeaveDays() {
    for (const colName of ['days', 'last_leave_days']) {
      const col = await db.prepare(`
        SELECT DATA_TYPE
        FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'leave_requests' AND COLUMN_NAME = ?
      `).get(colName);
      if (col && String(col.DATA_TYPE).toLowerCase() !== 'double') {
        await db.exec(`ALTER TABLE \`leave_requests\` MODIFY COLUMN \`${colName}\` DOUBLE DEFAULT ${colName === 'days' ? 1 : 'NULL'}`);
        console.log(`[migrate] leave_requests.${colName} → DOUBLE (รองรับลาครึ่งวัน 0.5)`);
      }
    }
  }
  await widenLeaveDays();

  // ผู้ใช้เดิม role 'member' → เปลี่ยนเป็น 'staff' (เจ้าหน้าที่ในสำนักงาน)
  await db.prepare("UPDATE users SET role = 'staff' WHERE role = 'member'").run();

  // ห้องประชุม: 2 ขั้นการอนุมัติ (อนุมัติขั้นต้น → อนุมัติขั้นสุดท้าย)
  const approvalRoom = await db.prepare("SELECT value FROM settings WHERE `key` = 'approval_room'").get();
  if (approvalRoom && approvalRoom.value === '1') {
    await db.prepare("UPDATE settings SET value = '2' WHERE `key` = 'approval_room'").run();
    console.log('[migrate] ตั้งค่าการอนุมัติห้องประชุมเป็น 2 ขั้น');
  }

  // ยานพาหนะ: 2 ขั้นการอนุมัติ (อนุมัติขั้นต้น → อนุมัติขั้นสุดท้าย)
  const approvalVehicle = await db.prepare("SELECT value FROM settings WHERE `key` = 'approval_vehicle'").get();
  if (approvalVehicle && approvalVehicle.value === '1') {
    await db.prepare("UPDATE settings SET value = '2' WHERE `key` = 'approval_vehicle'").run();
    console.log('[migrate] ตั้งค่าการอนุมัติยานพาหนะเป็น 2 ขั้น');
  }

  // รวมรายการผู้อนุมัติห้องประชุม + ยานพาหนะเป็นชุดเดียว (approvers_booking)
  // เพื่อให้คนที่ admin ตั้งสิทธิ์ไว้ ใช้ร่วมกันทั้ง 2 ระบบ
  const existingBooking = await db
    .prepare("SELECT value FROM settings WHERE `key` = 'approvers_booking'")
    .get();
  if (!existingBooking) {
    const read = async (key) => {
      const row = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
      try {
        const o = JSON.parse(row ? row.value : '{}');
        return o && typeof o === 'object' ? o : {};
      } catch (e) {
        return {};
      }
    };
    const merge = (a, b) => [
      ...new Set([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]),
    ];
    const r = await read('room_approvers');
    const v = await read('vehicle_approvers');
    const merged = {
      1: merge(r['1'], v['1']).map(Number),
      2: merge(r['2'], v['2']).map(Number),
    };
    await db
      .prepare("INSERT INTO settings (`key`, value) VALUES ('approvers_booking', ?)")
      .run(JSON.stringify(merged));
    console.log(
      '[migrate] รวมรายการผู้อนุมัติห้องประชุม+ยานพาหนะเป็น approvers_booking:',
      JSON.stringify(merged)
    );
  }

  /*
   * คีย์เวิร์ดหนังสือราชการ (doc_keywords): เก็บคำที่เคยกรอกในช่อง เรื่อง / หนังสือจาก /
   * ถึง / หมายเหตุ ไว้แนะนำตลอด (ผู้ใช้สั่ง 15 ธ.ค. 2569)
   *
   * - รันเฉพาะครั้งแรกเมื่อตารางยังว่าง → ดูดค่าจากหนังสือเดิมทั้งหมด (ข้ามหนังสือลับ)
   * - หลังจากนั้น route เป็นคนบันทึกทุกครั้งที่สร้าง/แก้หนังสือ
   */
  async function backfillDocKeywords() {
    try {
      const cnt = await db.prepare('SELECT COUNT(*) c FROM doc_keywords').get();
      if (Number(cnt && cnt.c) > 0) return;
      const fields = ['title', 'from_org', 'to_org', 'note'];
      const norm = (v) => {
        const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
        return t.length > 500 ? t.slice(0, 500) : t;
      };
      let total = 0;
      for (const field of fields) {
        const rows = await db.prepare(`SELECT
            d.\`${field}\` AS v,
            CASE WHEN d.sender_type IN ('school','school_to_school') OR COALESCE(u.user_group,'office') = 'school'
                 THEN CONCAT('school:', COALESCE(NULLIF(d.school_code,''), NULLIF(u.school_code,''), ''))
                 ELSE 'office' END AS scope,
            MAX(d.created_at) AS last_at,
            COUNT(*) AS c
          FROM documents d LEFT JOIN users u ON u.id = d.created_by
          WHERE COALESCE(d.is_secret, 0) = 0 AND TRIM(COALESCE(d.\`${field}\`, '')) <> ''
          GROUP BY d.\`${field}\`, scope`).all();
        for (const r of rows) {
          const v = norm(r.v);
          if (!v) continue;
          const h = crypto.createHash('sha256').update(field + '\u0000' + v).digest('hex');
          const at = String(r.last_at || '').trim() || new Date().toISOString().slice(0, 19).replace('T', ' ');
          try {
            await db.prepare(`INSERT IGNORE INTO doc_keywords
              (field, value, value_hash, scope, use_count, created_at, last_used_at)
              VALUES (?,?,?,?,?,?,?)`).run(field, v, h, String(r.scope || ''), Math.max(1, Number(r.c) || 1), at, at);
            total += 1;
          } catch (e) { /* แถวซ้ำ/ค่าเกิน — ข้าม */ }
        }
      }
      if (total) console.log(`[migrate] เก็บคีย์เวิร์ดหนังสือราชการเดิม ${total} รายการ (doc_keywords)`);
    } catch (e) {
      console.error('[migrate] backfill doc_keywords ไม่สำเร็จ:', e.message);
    }
  }
  await backfillDocKeywords();

  /*
   * ล้างเลขหนังสือรับเก่าของหนังสือจากโรงเรียนที่ยังไม่ลงทะเบียน (ผู้ใช้สั่ง 17 ธ.ค. 2569)
   *   เดิม POST /documents ออกรันเลข reg_no ให้ทันทีตอนโรงเรียนส่ง → รายการใน ▼ หนังสือรับ
   *   มีเลขหนังสือรับทั้งที่ยังไม่ลงทะเบียน (และไปซ้ำกับเลขที่ลงทะเบียนจริง)
   *   ตอนนี้เลขหนังสือรับจะออกให้ตอนกดบันทึกใน ▼ ลงทะเบียนรับหนังสือ เท่านั้น
   */
  async function clearUnregisteredSchoolRegNo() {
    try {
      const r = await db.prepare(`UPDATE documents SET reg_no = ''
        WHERE doc_type = 'outgoing' AND sender_type = 'school'
          AND COALESCE(is_registered, 0) = 0 AND COALESCE(reg_no, '') <> ''`).run();
      const n = Number(r && (r.changes || r.affectedRows)) || 0;
      if (n) console.log(`[migrate] ล้างเลขหนังสือรับของหนังสือจากโรงเรียนที่ยังไม่ลงทะเบียน ${n} รายการ`);
    } catch (e) {
      console.error('[migrate] ล้างเลขหนังสือรับที่ยังไม่ลงทะเบียนไม่สำเร็จ:', e.message);
    }
  }
  await clearUnregisteredSchoolRegNo();
}

// ── Seed ────────────────────────────────────────────────────────────────────
/**
 * ข้อมูลตัวอย่าง (โรงเรียน/ยานพาหนะ/ห้องประชุม/งบประมาณ/งานวิชาการ/รายการจอง)
 * สร้างเฉพาะเมื่อสั่ง `node db.js --seed` (หรือ SEED_SAMPLE=1) เท่านั้น
 *
 * ⚠️ ทำไมต้องแยกจาก `--init`
 *   deploy รัน `node db.js --init` ทุกครั้ง และ server.js เรียก bootstrap() ทุกครั้งที่บูต
 *   เดิม seed() สร้างข้อมูลตัวอย่างเมื่อ "ตารางว่าง" → ถ้าแอดมินลบข้อมูลตัวอย่างทิ้ง
 *   มันจะโผล่กลับมาเองในรอบถัดไปพร้อมวันที่ใหม่
 *   (เจอจริง 25 ต.ค. 2569: ล็อกอินเป็น admin แล้วมี "จองยานพาหนะ/จองห้องประชุม"
 *    ที่ไม่มีใครสร้าง เพราะ deploy/รีสตาร์ทสร้างให้ — วันที่ = วันที่ deploy)
 *
 *   ข้อมูลที่จำเป็นจริง (settings, บัญชี admin, เนื้อหาหน้าสำนักงาน) ยังสร้างเหมือนเดิม
 */
const SEED_SAMPLE = process.env.SEED_SAMPLE === '1' || process.argv.includes('--seed');

async function seed() {
  // จำนวนขั้นการอนุมัติของแต่ละระบบ (ห้องประชุม = 2 ขั้น: อนุมัติขั้นต้น → อนุมัติขั้นสุดท้าย)
  //
  // ⚠️ ไม่ seed approval_travel / approval_leave อีกแล้ว
  //   สองระบบนี้นับจำนวนขั้นจากคอลัมน์ที่ admin เลือกรายคน ไม่ใช่ค่ากลาง
  //     · ระบบลา    → leaveChainLevels()      อ่าน leave_approvers
  //     · ไปราชการ → travelChainLevels()    อ่าน travel_approvers
  //   ค่าเดิม (1) เคยทำให้คอลัมน์ "ผู้อนุมัติ"/"ผู้ตรวจสอบ" ที่ตั้งไว้ไม่เคยถูกใช้
  //   ถ้าใครเผลอกลับไปอ่านค่านี้ จะกลับไปพังซ้ำแบบเดิม — ดู approvals.js
  for (const [key, def] of [
    ['approval_vehicle', '2'],
    ['approval_room', '2'],
    ['time_edit_users', '[]'],
    ['room_approvers', '{}'],
    ['vehicle_approvers', '{}'],
    ['approvers_booking', '{}'],
    ['memo_approvers', '{}'],
  ]) {
    const found = await db.prepare('SELECT value FROM settings WHERE `key` = ?').get(key);
    if (!found) {
      await db.prepare('INSERT INTO settings (`key`, value) VALUES (?,?)').run(key, def);
    }
  }

  // บัญชีผู้ดูแลระบบ: username = admin (เดิมใช้ joey2343 — เปลี่ยนชื่อให้เป็น admin, ข้อมูลอื่นคงเดิม)
  const admin = await db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
  if (!admin) {
    const old = await db.prepare('SELECT id FROM users WHERE username = ?').get('joey2343');
    if (old) {
      await db.prepare('UPDATE users SET username = ? WHERE id = ?').run('admin', old.id);
      console.log('[seed] เปลี่ยนชื่อบัญชีผู้ดูแลระบบ: joey2343 → admin');
    } else {
      const hash = bcrypt.hashSync('Joey2343**', 10);
      await db
        .prepare(`INSERT INTO users (username, password_hash, title, full_name, citizen_id, position, workplace, role, status, approved_at)
                  VALUES (?,?,?,?,?,?,?,?,?, NOW())`)
        .run(
          'admin',
          hash,
          'นาย',
          'ผู้ดูแลระบบ (Admin)',
          '0000000000000',
          'ผู้ดูแลระบบ',
          'กลุ่มอำนวยการ',
          'admin',
          'active'
        );
      console.log('[seed] สร้างบัญชีผู้ดูแลระบบ: admin');
    }
  }

  const count = await db.prepare('SELECT COUNT(*) c FROM office_sections').get();
  if (count.c === 0) {
    const insert = db.prepare(
      'INSERT INTO office_sections (`key`, title, content, sort) VALUES (?,?,?,?)'
    );
    await insert.run(
      'history',
      'ประวัติความเป็นมา',
      `สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2 เป็นหน่วยงานราชการสังกัดสำนักงานคณะกรรมการการศึกษาขั้นพื้นฐาน (สพฐ.) กระทรวงศึกษาธิการ รับผิดชอบการบริหารจัดการศึกษาระดับประถมศึกษาและขยายโอกาสทางการศึกษาในเขตพื้นที่จังหวัดแพร่ เขต 2 ครอบคลุมอำเภอเด่นชัย อำเภอลอง อำเภอวังชิ้น อำเภอสอง อำเภอสบเมย อำเภอหนองม่วงไข่ และอำเภอร้องกวาง\n\n(สามารถแก้ไขเนื้อหาส่วนนี้ได้โดยผู้ดูแลระบบ)`,
      1
    );
    await insert.run(
      'vision',
      'วิสัยทัศน์ (Vision)',
      `"องค์กรคุณภาพ บริหารจัดการศึกษาให้ทันสมัย บุคลากรเป็นมืออาชีพ ผู้เรียนมีคุณภาพตามมาตรฐานสู่ความสุขอย่างยั่งยืน"\n\n**พันธกิจ (Mission)**\n1. ส่งเสริมการจัดการศึกษาให้มีคุณภาพตามมาตรฐานการศึกษา\n2. พัฒนาบุคลากรทางการศึกษาให้เป็นมืออาชีพ\n3. บริหารจัดการทรัพยากรอย่างมีประสิทธิภาพ โปร่งใส ตรวจสอบได้\n4. ส่งเสริมการมีส่วนร่วมของทุกภาคส่วนในการจัดการศึกษา`,
      2
    );
    await insert.run(
      'structure',
      'โครงสร้างหน่วยงาน',
      `- กลุ่มอำนวยการ\n- กลุ่มบริหารงานบุคคล\n- กลุ่มนโยบายและแผน\n- กลุ่มส่งเสริมการจัดการศึกษา\n- กลุ่มนิเทศ ติดตาม และประเมินผลการจัดการศึกษา\n- กลุ่มบริหารการเงินและสินทรัพย์\n- หน่วยตรวจสอบภายใน\n\n(สามารถแก้ไขเนื้อหาส่วนนี้ได้โดยผู้ดูแลระบบ)`,
      3
    );
    await insert.run(
      'contact',
      'ที่อยู่และการติดต่อ',
      `ที่อยู่ : สำนักงานเขตพื้นที่การศึกษาประถมศึกษาแพร่ เขต 2\nโทรศัพท์ : 0-0000-0000\nโทรสาร : 0-0000-0000\nอีเมล : phrae2@example.go.th\nเว็บไซต์ : www.phrae2.example.go.th\n\n(สามารถแก้ไขเนื้อหาส่วนนี้ได้โดยผู้ดูแลระบบ)`,
      4
    );
    await insert.run(
      'duty',
      'อำนาจหน้าที่',
      `1. อำนาจหน้าที่ตามกฎหมายว่าด้วยระเบียบบริหารราชการกระทรวงศึกษาธิการ\n2. จัดทำนโยบาย แผนพัฒนา และมาตรฐานการศึกษาของเขตพื้นที่การศึกษา ให้สอดคล้องกับนโยบายและมาตรฐานการศึกษาชาติ\n3. วิเคราะห์ จัดสรรงบประมาณเงินอุดหนุนทั่วไปของสถานศึกษา และหน่วยงานในสังกัด\n4. ประสาน ส่งเสริม สนับสนุน และพัฒนาหลักสูตรการศึกษาร่วมกับสถานศึกษาในสังกัด\n5. ศึกษาวิเคราะห์ วิจัย ติดตาม ตรวจสอบ และประเมินผลการจัดการศึกษา\n6. กำกับดูแล ดูแล ปลดเปลื้องและพิทักษ์สิทธิเด็กและเยาวชนในเขตพื้นที่การศึกษา\n7. ปฏิบัติภารกิจอื่นตามที่ได้รับมอบหมาย\n\n(สามารถแก้ไขเนื้อหาส่วนนี้ได้โดยผู้ดูแลระบบ)`,
      5
    );
    console.log('[seed] สร้างข้อมูลพื้นฐานหน่วยงาน');
  }

  const schoolCount = await db.prepare('SELECT COUNT(*) c FROM schools').get();
  if (SEED_SAMPLE && schoolCount.c === 0) {
    const insert = db.prepare(
      `INSERT INTO schools (code, name, district, address, principal, phone, level, lat, lng, notes)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    );
    const schools = [
      ['10130101', 'โรงเรียนอนุบาลเด่นชัย', 'เด่นชัย', 'ต.เด่นชัย อ.เด่นชัย จ.แพร่', 'นายสมชาย ใจดี', '054-000000', 'อนุบาล - ป.6', 18.228, 100.143, 'ข้อมูลตัวอย่าง'],
      ['10130102', 'โรงเรียนเด่นชัยวิทยาคม', 'เด่นชัย', 'ต.เด่นชัย อ.เด่นชัย จ.แพร่', 'นางสาววิไล รักเรียน', '054-000001', 'ม.1 - ม.6', 18.235, 100.135, 'ข้อมูลตัวอย่าง'],
      ['10130201', 'โรงเรียนบ้านแม่คำมี', 'ลอง', 'ต.แม่ปาน อ.ลอง จ.แพร่', 'นายประเสริฐ มากมี', '054-000002', 'อนุบาล - ป.6', 18.100, 99.855, 'ข้อมูลตัวอย่าง'],
      ['10130202', 'โรงเรียนชุมชนบ้านแม่หล่าย', 'ลอง', 'ต.แม่หล่าย อ.ลอง จ.แพร่', 'นางทองดี ใจบุญ', '054-000003', 'อนุบาล - ม.3', 18.085, 99.845, 'ข้อมูลตัวอย่าง'],
      ['10130301', 'โรงเรียนวังชิ้นวิทยา', 'วังชิ้น', 'ต.วังชิ้น อ.วังชิ้น จ.แพร่', 'นายไกรสร แก้วใส', '054-000004', 'ม.1 - ม.6', 17.900, 99.610, 'ข้อมูลตัวอย่าง'],
      ['10130401', 'โรงเรียนสบเมยวิทยาคม', 'สบเมย', 'ต.แม่เกิ๋ง อ.สบเมย จ.แพร่', 'นางสาวศรีวรรณ แสงจันทร์', '054-000005', 'ม.1 - ม.6', 18.080, 99.780, 'ข้อมูลตัวอย่าง'],
      ['10130501', 'โรงเรียนหนองม่วงไข่พิทยาคม', 'หนองม่วงไข่', 'ต.หนองม่วงไข่ อ.หนองม่วงไข่ จ.แพร่', 'นายอดิศักดิ์ หมื่นศรี', '054-000006', 'ม.1 - ม.6', 18.290, 100.060, 'ข้อมูลตัวอย่าง'],
      ['10130601', 'โรงเรียนร้องกวางอนุสรณ์', 'ร้องกวาง', 'ต.ร้องกวาง อ.ร้องกวาง จ.แพร่', 'นางพัชรี วงศ์ใหม่', '054-000007', 'อนุบาล - ม.3', 18.330, 100.175, 'ข้อมูลตัวอย่าง'],
      ['10130701', 'โรงเรียนบ้านสองแคว', 'สอง', 'ต.สอง อ.สอง จ.แพร่', 'นายสามารถ วัฒนา', '054-000008', 'อนุบาล - ป.6', 18.190, 100.100, 'ข้อมูลตัวอย่าง'],
    ];
    for (const s of schools) await insert.run(...s);
    console.log('[seed] สร้างข้อมูลโรงเรียนตัวอย่าง');
  }

  const vCount = await db.prepare('SELECT COUNT(*) c FROM vehicles').get();
  if (SEED_SAMPLE && vCount.c === 0) {
    const insert = db.prepare(
      'INSERT INTO vehicles (name, plate, type, capacity, status, notes) VALUES (?,?,?,?,?,?)'
    );
    await insert.run('รถตู้โดยสาร 12 ที่นั่ง', 'กฉ 1234 แพร่', 'รถตู้', 12, 'available', 'ข้อมูลตัวอย่าง');
    await insert.run('รถยนต์นั่งส่วนกลาง', 'กท 5678 แพร่', 'รถยนต์', 5, 'available', 'ข้อมูลตัวอย่าง');
    await insert.run('รถกระบะบรรทุกของ', 'บฉ 9012 แพร่', 'รถกระบะ', 4, 'available', 'ข้อมูลตัวอย่าง');
    console.log('[seed] สร้างข้อมูลยานพาหนะตัวอย่าง');
  }

  const rCount = await db.prepare('SELECT COUNT(*) c FROM rooms').get();
  if (SEED_SAMPLE && rCount.c === 0) {
    const insert = db.prepare(
      'INSERT INTO rooms (name, capacity, location, equipment, status) VALUES (?,?,?,?,?)'
    );
    await insert.run('ห้องประชุมใหญ่ ชั้น 2', 60, 'อาคารอำนวยการ ชั้น 2', 'โปรเจกเตอร์, จอ, ไมโครโฟน, เครื่องเสียง', 'available');
    await insert.run('ห้องประชุมกลุ่มบริหาร', 20, 'อาคารอำนวยการ ชั้น 1', 'ทีวี LED, กระดานไวท์บอร์ด', 'available');
    await insert.run('ห้องประชุมอบรมสัมมนา', 40, 'อาคารเอนกประสงค์', 'โปรเจกเตอร์, คอมพิวเตอร์, เครื่องเสียง', 'available');
    console.log('[seed] สร้างข้อมูลห้องประชุมตัวอย่าง');
  }

  const bCount = await db.prepare('SELECT COUNT(*) c FROM budgets').get();
  if (SEED_SAMPLE && bCount.c === 0) {
    const insert = db.prepare(
      'INSERT INTO budgets (year, category, plan, note, sort) VALUES (?,?,?,?,?)'
    );
    await insert.run(2569, 'งบบุคลากร', 0, 'ค่าตอบแทนบุคลากร', 1);
    await insert.run(2569, 'งบดำเนินงาน', 0, 'ค่าใช้จ่ายในการดำเนินงานประจำ', 2);
    await insert.run(2569, 'งบลงทุน', 0, 'ครุภัณฑ์และที่ดินสิ่งก่อสร้าง', 3);
    await insert.run(2569, 'งบรายจ่ายอื่น', 0, 'ค่าใช้จ่ายอื่น ๆ', 4);
    console.log('[seed] สร้างข้อมูลงบประมาณตัวอย่าง');
  }

  const aCount = await db.prepare('SELECT COUNT(*) c FROM academic_projects').get();
  if (SEED_SAMPLE && aCount.c === 0) {
    const insert = db.prepare(
      `INSERT INTO academic_projects (name, kind, detail, date_from, date_to, status, responsible, budget, result)
       VALUES (?,?,?,?,?,?,?,?,?)`
    );
    await insert.run('โครงการยกระดับผลสัมฤทธิ์ทางการเรียน O-NET', 'project', 'พัฒนาครูและนักเรียนเพื่อยกระดับผลการทดสอบระดับชาติ', '2569-05-01', '2569-09-30', 'planned', 'กลุ่มนิเทศ ติดตามฯ', 50000, '');
    await insert.run('กิจกรรมพัฒนาการอ่านออกเขียนได้', 'activity', 'ส่งเสริมการอ่านของนักเรียนระดับประถมศึกษา', '2569-06-01', '2569-12-31', 'ongoing', 'กลุ่มส่งเสริมการจัดการศึกษา', 20000, '');
    await insert.run('โครงการโรงเรียนปลอดขยะ', 'project', 'ส่งเสริมการจัดการขยะในสถานศึกษา', '2569-07-01', '2569-11-30', 'planned', 'กลุ่มนิเทศ ติดตามฯ', 15000, '');
    console.log('[seed] สร้างข้อมูลงานวิชาการตัวอย่าง');
  }

  // ── ตัวอย่างรายการจอง (ยานพาหนะ + ห้องประชุม) ─────────────────────────
  // ⚠️ เป็นข้อมูลตัวอย่างสำหรับ dev เท่านั้น — สร้างเมื่อ `node db.js --seed`
  //    ห้ามสร้างอัตโนมัติตอนบูต/deploy เพราะผู้ใช้จะเห็น "รายการจองที่ไม่มีใครสร้าง"
  //    ปรากฏขึ้นเองในหน้าจอง (วันที่ = วันที่ deploy)
  //
  // ⚠️ ช่อง date เก็บเป็น ค.ศ. (YYYY-MM-DD) ไม่ใช่ พ.ศ.
  //    เพราะ applyYearFilter() แปลงปี พ.ศ. → ช่วง ค.ศ. ก่อนเทียบ
  //    ถ้าใส่ปี พ.ศ. รายการจะถูกกรองทิ้ง และหน้าจองจะดูว่างเปล่า
  const todayISO = new Date().toISOString().slice(0, 10);

  const vBooking = await db.prepare('SELECT COUNT(*) c FROM vehicle_bookings').get();
  if (SEED_SAMPLE && vBooking.c === 0) {
    const vehicle = await db.prepare('SELECT id FROM vehicles ORDER BY id LIMIT 1').get();
    if (vehicle) {
      await db
        .prepare(
          `INSERT INTO vehicle_bookings (vehicle_id, user_id, date, start_time, end_time,
             purpose, destination, passengers, status, note, total_days, passenger_count, controller)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(
          vehicle.id,
          1,
          todayISO,
          '09:00',
          '12:00',
          'ประชุมผู้บริหารสำนักงาน',
          'ห้องประชุมใหญ่ ชั้น 2',
          8,
          'pending',
          'รายการตัวอย่าง',
          1,
          8,
          'ผู้ควบคุมยาน (ตัวอย่าง)'
        );
      console.log('[seed] สร้างรายการจองยานพาหนะตัวอย่าง');
    }
  }

  const rBooking = await db.prepare('SELECT COUNT(*) c FROM room_bookings').get();
  if (SEED_SAMPLE && rBooking.c === 0) {
    const room = await db.prepare('SELECT id FROM rooms ORDER BY id LIMIT 1').get();
    if (room) {
      await db
        .prepare(
          `INSERT INTO room_bookings (room_id, user_id, date, start_time, end_time,
             topic, attendees, status, note)
           VALUES (?,?,?,?,?,?,?,?,?)`
        )
        .run(room.id, 1, todayISO, '13:30', '16:30', 'ประชุมกลุ่มงานส่งเสริมฯ', 25, 'pending', 'รายการตัวอย่าง');
      console.log('[seed] สร้างรายการจองห้องประชุมตัวอย่าง');
    }
  }
}

// ── Bootstrap ───────────────────────────────────────────────────────────────

/** สร้าง schema + migration + seed — ปลอดภัยเมื่อเรียกซ้ำ (idempotent) */
async function bootstrap() {
  await db.exec(SCHEMA_SQL);
  await migrate();
  await seed();
  return true;
}

module.exports = db;
module.exports.bootstrap = bootstrap;
module.exports.migrate = migrate;
module.exports.seed = seed;
module.exports.COLUMN_MIGRATIONS = COLUMN_MIGRATIONS;
module.exports.SCHEMA_SQL = SCHEMA_SQL;

// รองรับคำสั่ง: node db.js --seed  |  node db.js --init
if (require.main === module) {
  const wantSeed = process.argv.includes('--seed');
  const wantInit = process.argv.includes('--init');
  if (wantSeed || wantInit) {
    db.init()
      .then(() => bootstrap())
      .then(() => {
        console.log(`ฐานข้อมูล: ${db.connectionInfo}`);
        console.log(wantInit ? 'สร้าง schema เสร็จเรียบร้อย' : 'Seeding database เสร็จเรียบร้อย');
        return db.close();
      })
      .then(() => process.exit(0))
      .catch((err) => {
        console.error('เกิดข้อผิดพลาด:', err);
        process.exit(1);
      });
  }
}
