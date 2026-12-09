'use strict';
const BASE = 'https://p2-smart.phrae2.go.th';

(async () => {
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'Joey2343**' }),
  });
  const sid = (login.headers.getSetCookie() || []).map((c) => c.split(';')[0]).find((c) => c.startsWith('sid='));
  const cookie = decodeURIComponent(sid.slice(4));
  const H = { Cookie: 'sid=' + cookie };

  for (const url of ['/api/my-incoming', '/api/my-incoming?source=school', '/api/my-incoming?source=office']) {
    const j = await (await fetch(BASE + url, { headers: H })).json();
    const rows = j.documents || [];
    const unreg = rows.filter((d) => String(d.sender_type || '') === 'school' && Number(d.is_registered || 0) === 0);
    console.log(url, '→ rows=' + rows.length, 'unregistered-school=' + unreg.length);
    unreg.forEach((d) => console.log('   ', JSON.stringify({ id: d.id, title: d.title, from: d.from_org, date: d.date, to: d.to_org })));
  }

  // ลองดูรายการ outgoing ฝั่งสำนักงานว่าเห็นใบของโรงเรียนไหม
  const out = await (await fetch(BASE + '/api/documents?doc_type=outgoing&source=school', { headers: H })).json();
  console.log('/api/documents?doc_type=outgoing&source=school →', (out.documents || []).length);
})();
