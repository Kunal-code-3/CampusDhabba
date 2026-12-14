// Run with: npm test   (starts a throwaway server and checks the main rules)
const { spawn } = require('node:child_process');
const assert = require('node:assert');
const base = 'http://localhost:3999';
const server = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, PORT: 3999, DB_FILE: ':memory:',
  INVITE_CODE: '', NODE_ENV: 'test', ADMIN_PHONE: '9999999999', ADMIN_PASSWORD: 'admin-test-password' } });

async function call(cookie, path, body) {
  const res = await fetch(base + '/api/' + path, { headers: { cookie, ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) });
  return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
}
const signup = (name, phone, role) => call('', 'signup', { name, phone, role, password: 'secret12', spot: '', roll: 'R-' + phone.slice(-3), fssai: '', agree: 'on' });
const login = (phone, password) => call('', 'login', { phone, password });

(async () => {
  await new Promise(r => server.stdout.once('data', r));
  const admin = (await login('9999999999', 'admin-test-password')).cookie;
  const s = await signup('Priya', '9000000001', 'dayscholar');
  const x = await signup('Rahul', '9000000002', 'hosteller');
  const y = await signup('Kiran', '9000000003', 'hosteller');
  const [seller, a, b] = [s.cookie, x.cookie, y.cookie];
  assert.equal((await call(a, 'dishes')).status, 403, 'pending accounts see nothing');
  assert.equal((await call(a, 'admin')).status, 403, 'students are not admins');
  for (const u of [s, x, y]) assert.equal((await call(admin, `admin/users/${u.data.id}`, { action: 'approve' })).status, 200);

  const dish = { title: 'Rajma chawal', about: '', price: 60, qty: 2, veg: true, day: 'tomorrow', time: '13:00', place: 'Library' };
  assert.equal((await call(a, 'dishes', dish)).status, 403, 'hostellers cannot sell');
  const id = (await call(seller, 'dishes', dish)).data.id;
  const order = await call(a, 'orders', { dishId: id, qty: 1, note: '' });
  assert.equal(order.status, 200);
  assert.equal((await call(b, 'orders', { dishId: id, qty: 2, note: '' })).status, 409, 'cannot oversell');
  const oid = order.data.id;
  assert.equal((await call(b, `orders/${oid}/messages`)).status, 404, 'others cannot read a chat');
  assert.equal((await call(b, `orders/${oid}/report`, { reason: 'not my order' })).status, 404);
  assert.equal((await call(a, `orders/${oid}/status`, { status: 'accepted' })).status, 403, 'buyer cannot accept');
  for (const status of ['accepted', 'ready', 'completed']) assert.equal((await call(seller, `orders/${oid}/status`, { status })).status, 200);
  assert.equal((await call(a, `orders/${oid}/rate`, { stars: 5 })).status, 200);
  assert.equal((await call(a, `orders/${oid}/rate`, { stars: 1 })).status, 403, 'rate only once');

  assert.equal((await call(a, `orders/${oid}/report`, { reason: 'Food was cold' })).status, 200);
  assert.equal((await call(admin, 'admin')).data.reports.length, 1);

  const { temp } = (await call(admin, `admin/users/${x.data.id}`, { action: 'reset' })).data;
  assert.equal((await call(a, 'orders')).status, 401, 'reset logs the user out');
  const again = (await login('9000000002', temp)).cookie;
  assert.equal((await call(again, 'orders')).status, 403, 'must change the temporary password');
  assert.equal((await call(again, 'password', { current: temp, next: 'brandnew1' })).status, 200);
  assert.equal((await call(again, 'orders')).status, 200);

  const second = (await call(b, 'orders', { dishId: id, qty: 1, note: '' })).data.id;
  await call(admin, `admin/users/${s.data.id}`, { action: 'block' });
  assert.equal((await call(seller, 'orders')).status, 401, 'blocked users are signed out');
  assert.equal((await login('9000000001', 'secret12')).status, 403);
  assert.equal((await call(b, 'orders')).data.find(o => o.id === second).status, 'cancelled');
  assert.equal((await call(b, 'dishes')).data.length, 0);

  assert.equal((await call('', 'orders')).status, 401);
  assert.equal((await login('9000000003', 'wrong')).status, 401);
  console.log('All checks passed');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => server.kill());
