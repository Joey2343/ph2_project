'use strict';
/**
 * มาตรการป้องกันความปลอดภัยพื้นฐานของ P2-SMART
 *   · Security Headers + Content-Security-Policy (CSP)
 *   · ตรวจ Origin/Referer ของคำขอที่เปลี่ยนข้อมูล (กัน CSRF ข้ามเว็บ)
 *   · จำกัดจำนวนครั้งที่ล็อกอินผิดและสมัครสมาชิก (in-memory rate limit)
 *   · Header ปลอดภัยสำหรับไฟล์ใน /uploads (กัน HTML/SVG/JS ถูกเปิดเป็นหน้าเว็บ)
 *
 * ใช้ได้ทั้ง production (Apache/Express) และเซิร์ฟเวอร์ทดสอบ
 * — ไม่พึ่งพา package ภายนอก เพื่อให้ติดตั้ง/อัปเดตบนโฮสต์เดิมได้ทันที
 */
const path = require('path');

/**
 * Content Security Policy ของระบบ
 *   · script รับเฉพาะไฟล์ของเว็บตัวเอง (ไม่มี inline script / eval)
 *   · style อนุญาต inline style ของ Vue/Leaflet + Google Fonts
 *   · แผนที่ใช้ OSM tiles และคำนวณเส้นทาง OSRM
 *   · ห้ามฝังเว็บใน iframe และห้ามส่งฟอร์มออกนอกเว็บ
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://tile.openstreetmap.org",
  "connect-src 'self' https://router.project-osrm.org https://fonts.googleapis.com https://fonts.gstatic.com",
  "worker-src 'self' blob:",
  "frame-src 'self' blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** ค่า Header ที่ต้องมีในทุก response */
const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

function setSecurityHeaders(res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
}

function securityHeaders(req, res, next) {
  setSecurityHeaders(res);
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (req.secure || proto === 'https') {
    if (String(process.env.P2_HSTS_DISABLED || '') !== '1') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    }
  }
  next();
}

/** ตรวจว่าคำขอมาจากเว็บเดียวกัน (ไม่มี Origin/Referer = client ปกติ เช่น curl/เทสต์ ให้ผ่าน) */
/** โฮสต์ของเว็บ production ที่อนุญาตเสมอแม้ reverse proxy จะเปลี่ยน Host header */
const DEFAULT_ALLOWED_HOSTS = ['p2-smart.phrae2.go.th'];

function requestHosts(req) {
  const hosts = new Set(DEFAULT_ALLOWED_HOSTS);
  const add = (raw) => {
    const v = String(raw || '').split(',')[0].trim().toLowerCase();
    if (v) hosts.add(v);
  };
  add(req.headers['x-forwarded-host']);
  add(req.headers.host);
  for (const h of String(process.env.P2_ALLOWED_ORIGINS || '').split(',')) {
    try { if (h.trim()) hosts.add(new URL(h.trim()).host.toLowerCase()); } catch (e) { /* ignore */ }
  }
  return hosts;
}

function originHost(raw) {
  if (!raw) return '';
  try { return new URL(String(raw)).host.toLowerCase(); } catch (e) { return ''; }
}

function sameOriginGuard(req, res, next) {
  const unsafe = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(req.method || '').toUpperCase());
  if (!unsafe) return next();
  const hosts = requestHosts(req);
  const origin = req.headers.origin ? originHost(req.headers.origin) : '';
  if (origin && hosts.size && !hosts.has(origin)) {
    return res.status(403).json({ error: 'คำขอถูกปฏิเสธ (Origin ไม่ตรงกับเว็บไซต์นี้)' });
  }
  if (!origin && req.headers.referer) {
    const ref = originHost(req.headers.referer);
    if (ref && hosts.size && !hosts.has(ref)) {
      return res.status(403).json({ error: 'คำขอถูกปฏิเสธ (Referer ไม่ตรงกับเว็บไซต์นี้)' });
    }
  }
  next();
}

/* ---------- จำกัดจำนวนครั้ง (in-memory sliding window) ---------- */
function clientIp(req) {
  return String((req && req.ip) || (req && req.socket && req.socket.remoteAddress) || 'unknown');
}

function createWindowLimiter({ windowMs, max, message }) {
  const buckets = new Map();
  const middleware = (req, res, next) => {
    const key = clientIp(req);
    const now = Date.now();
    if (buckets.size > 5000) {
      for (const [k, b] of buckets) if (!b || b.resetAt <= now) buckets.delete(k);
    }
    let b = buckets.get(key);
    if (!b || b.resetAt <= now) {
      b = { count: 0, resetAt: now + windowMs };
      buckets.set(key, b);
    }
    b.count += 1;
    if (b.count > max) {
      const retry = Math.max(1, Math.ceil((b.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retry));
      return res.status(429).json({ error: message });
    }
    next();
  };
  middleware.reset = () => buckets.clear();
  middleware._buckets = buckets;
  return middleware;
}

/* ---------- ล็อกอินผิดติดกัน ---------- */
const LOGIN_WINDOW_MS = Number(process.env.P2_LOGIN_WINDOW_MS) > 0 ? Number(process.env.P2_LOGIN_WINDOW_MS) : 10 * 60 * 1000;
const LOGIN_MAX_FAILS = Number(process.env.P2_LOGIN_MAX_FAILS) > 0 ? Number(process.env.P2_LOGIN_MAX_FAILS) : 8;
const loginBuckets = new Map();

function loginKey(req, username) {
  return clientIp(req) + '|' + String(username || '').trim().toLowerCase();
}

function pruneLoginBuckets(now) {
  if (loginBuckets.size < 500) return;
  for (const [k, b] of loginBuckets) if (!b || b.resetAt <= now) loginBuckets.delete(k);
}

/** คืน { retryAfterSec } ถ้าถูกจำกัดอยู่ หรือ null ถ้ายังล็อกอินได้ */
function loginBlocked(req, username) {
  const now = Date.now();
  pruneLoginBuckets(now);
  const b = loginBuckets.get(loginKey(req, username));
  if (!b) return null;
  if (b.resetAt <= now) {
    loginBuckets.delete(loginKey(req, username));
    return null;
  }
  if (b.count >= LOGIN_MAX_FAILS) {
    return { retryAfterSec: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
  }
  return null;
}

function recordLoginFailure(req, username) {
  const key = loginKey(req, username);
  const now = Date.now();
  let b = loginBuckets.get(key);
  if (!b || b.resetAt <= now) b = { count: 0, resetAt: now + LOGIN_WINDOW_MS };
  b.count += 1;
  loginBuckets.set(key, b);
  return b.count;
}

function clearLoginFailures(req, username) {
  loginBuckets.delete(loginKey(req, username));
}

function resetLoginFailures() {
  loginBuckets.clear();
}

/** Cookie ต้องมี Secure หรือไม่ — localhost/127.0.0.1 (dev/test) ไม่บังคับ */
function cookieSecure(req) {
  if (String(process.env.P2_COOKIE_SECURE || '') === '0') return false;
  if (String(process.env.P2_COOKIE_SECURE || '') === '1') return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (req.secure || proto === 'https') return true;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0].trim().toLowerCase();
  if (!host) return false;
  return host !== 'localhost' && host !== '127.0.0.1' && host !== '::1';
}

/* ---------- ไฟล์อัปโหลด ---------- */
const DANGEROUS_UPLOAD_EXT = new Set([
  '.html', '.htm', '.xhtml', '.xht', '.shtml', '.svg', '.svgz',
  '.js', '.mjs', '.cjs', '.xml', '.xsl', '.xslt',
  '.php', '.phtml', '.phar', '.php3', '.php4', '.php5', '.php7', '.phps',
  '.cgi', '.pl', '.py', '.rb', '.sh', '.bash', '.bat', '.cmd', '.ps1', '.jsp', '.asp', '.aspx',
  '.htaccess', '.htpasswd',
]);

function uploadSafetyHeaders(req, res, next) {
  // ไฟล์อัปโหลดไม่ควรถูกตีความเป็นหน้าเว็บ/สคริปต์
  res.removeHeader('Content-Security-Policy');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  let pathname = '';
  try { pathname = decodeURIComponent(String(req.path || '')); } catch (e) { pathname = String(req.path || ''); }
  const base = path.basename(pathname).toLowerCase();
  const ext = path.extname(base).toLowerCase();
  if (DANGEROUS_UPLOAD_EXT.has(ext) || DANGEROUS_UPLOAD_EXT.has(base)) {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment');
  } else if (['.pdf', '.txt'].includes(ext)) {
    res.setHeader('Content-Disposition', 'inline');
  }
  next();
}

/* ---------- limiters ที่ใช้จริง ---------- */
const registerLimiter = createWindowLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.P2_REGISTER_MAX) > 0 ? Number(process.env.P2_REGISTER_MAX) : 30,
  message: 'สมัครสมาชิกบ่อยเกินไป กรุณาลองใหม่ภายหลัง',
});

function resetAll() {
  resetLoginFailures();
  registerLimiter.reset();
}

module.exports = {
  CSP,
  SECURITY_HEADERS,
  securityHeaders,
  setSecurityHeaders,
  sameOriginGuard,
  createWindowLimiter,
  registerLimiter,
  loginBlocked,
  recordLoginFailure,
  clearLoginFailures,
  resetLoginFailures,
  cookieSecure,
  uploadSafetyHeaders,
  DANGEROUS_UPLOAD_EXT,
  resetAll,
};
