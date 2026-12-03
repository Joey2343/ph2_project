'use strict';
/**
 * ทดสอบอัปโหลดไฟล์แนบ 15 MB บน production (ผ่าน nginx → Node)
 *   แล้วลบหนังสือทดสอบทิ้งทันที (ลบไฟล์บนดิสก์ด้วย)
 * ใช้: node scripts/_tmp-prod-upload-test.js
 */
const https = require('https');

const BASE = 'https://p2-smart.phrae2.go.th';
const MB = 1024 * 1024;

function req(method, path, body, cookie, extraHeaders) {
  return new Promise((resolve, reject) => {
    const u = new URL(BASE + path);
    const data = body || null;
    const r = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method,
      headers: {
        ...(data ? { 'Content-Length': data.length } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(extraHeaders || {}),
      },
    }, (res) => {
      let out = '';
      res.on('data', (c) => { out += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: out }));
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

function multipart(fields, file) {
  const boundary = '----p2test' + Date.now();
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`));
  parts.push(file.data);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

(async () => {
  const lg = await req('POST', '/api/auth/login', Buffer.from(JSON.stringify({ username: 'admin', password: 'Joey2343**' })),
    null, null, { 'Content-Type': 'application/json' });
  if (lg.status !== 200) { console.log('login failed', lg.status, lg.body.slice(0, 200)); process.exit(1); }
  const cookie = (lg.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');

  const title = 'ทดสอบอัปโหลด 15MB ' + new Date().toISOString();
  const mp = multipart(
    { doc_type: 'order', title, date: '2026-12-03', sender_type: 'registered' },
    { name: 'prod-15mb.pdf', type: 'application/pdf', data: Buffer.alloc(15 * MB, 5) },
  );
  const up = await req('POST', '/api/documents', mp.body, cookie, { 'Content-Type': mp.contentType });
  console.log('upload 15MB →', up.status, up.body.slice(0, 200));
  let id = 0;
  try { id = Number(JSON.parse(up.body).id) || 0; } catch (e) { id = 0; }
  if (id) {
    const del = await req('DELETE', '/api/documents/' + id, null, cookie);
    console.log('delete →', del.status, del.body.slice(0, 160));
  }
})();
