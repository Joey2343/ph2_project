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

  const badges = await (await fetch(BASE + '/api/doc-badges', { headers: { Cookie: 'sid=' + cookie } })).json();
  console.log('badges:', JSON.stringify(badges));

  const inc = await (await fetch(BASE + '/api/my-incoming?source=school', { headers: { Cookie: 'sid=' + cookie } })).json();
  const rows = inc.documents || [];
  console.log('my-incoming(source=school) =', rows.length);

  const awaiting = rows.filter((d) => Number(d.is_registered || 0) === 0);
  console.log('ยังไม่ลงทะเบียน (is_registered=0) =', awaiting.length);
  awaiting.forEach((d) => {
    console.log(JSON.stringify({
      id: d.id,
      reg_no: d.reg_no || '',
      doc_no: d.doc_no,
      date: d.date,
      title: d.title,
      from_org: d.from_org,
      creator: d.creator_name,
      creator_group: d.creator_group,
      sender_type: d.sender_type,
      is_dispatch: d.is_dispatch,
      is_read: d.is_read,
      created_at: d.created_at,
    }));
  });
})();
