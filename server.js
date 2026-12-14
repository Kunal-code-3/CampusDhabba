// CampusDhabba server. No packages needed: Node 22.13+ only.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const INVITE = process.env.INVITE_CODE || ''; // set this so only your college can sign up
const PROD = process.env.NODE_ENV === 'production';
// on a host, point DATA_DIR at a disk that survives restarts
const DATA = process.env.DATA_DIR || __dirname;
fs.mkdirSync(DATA, { recursive: true });
// keeps using the database from before the rename, if you copied it over
const oldDb = path.join(DATA, 'tiffinmate.db');
const DB_FILE = process.env.DB_FILE || (fs.existsSync(oldDb) ? oldDb : path.join(DATA, 'campusdhabba.db'));
const db = new DatabaseSync(DB_FILE);

db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
  pass TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('hosteller','dayscholar')), spot TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS dishes(id INTEGER PRIMARY KEY, seller_id INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL, about TEXT NOT NULL, price INTEGER NOT NULL, qty INTEGER NOT NULL, veg INTEGER NOT NULL,
  day TEXT NOT NULL, time TEXT NOT NULL, place TEXT NOT NULL, photo TEXT, open INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, dish_id INTEGER NOT NULL REFERENCES dishes(id),
  buyer_id INTEGER NOT NULL REFERENCES users(id), qty INTEGER NOT NULL, total INTEGER NOT NULL,
  note TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'requested', stars INTEGER, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  user_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, created INTEGER NOT NULL);
`);

db.exec(`CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id),
  user_id INTEGER NOT NULL REFERENCES users(id), reason TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)`);
function addColumn(table, name, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
}
addColumn('users', 'status', "TEXT NOT NULL DEFAULT 'active'");
addColumn('users', 'roll', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'fssai', "TEXT NOT NULL DEFAULT ''");
addColumn('users', 'is_admin', 'INTEGER NOT NULL DEFAULT 0');
addColumn('users', 'must_change', 'INTEGER NOT NULL DEFAULT 0');
addColumn('sessions', 'created', 'INTEGER NOT NULL DEFAULT 0');

const one = (sql, ...p) => db.prepare(sql).get(...p);
const all = (sql, ...p) => db.prepare(sql).all(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);

class Fail extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
const must = (ok, msg, code) => { if (!ok) throw new Fail(msg, code); };
const text = (v, label, max, min = 1) => {
  const s = String(v ?? '').trim();
  must(s.length >= min && s.length <= max, `${label} must be ${min} to ${max} characters`);
  return s;
};
const int = (v, label, min, max) => {
  const n = Number(v);
  must(Number.isInteger(n) && n >= min && n <= max, `${label} must be a number from ${min} to ${max}`);
  return n;
};
// Calendar day in India, offset in days
const dayStr = (offset = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(Date.now() + offset * 864e5);

const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(pw, salt, 32).toString('hex');
const checkPw = (pw, stored) =>
  crypto.timingSafeEqual(Buffer.from(hash(pw, stored.split(':')[0])), Buffer.from(stored));

const attempts = new Map(); // phone -> {n, until}
const publicUser = u => ({ id: u.id, name: u.name, role: u.role, spot: u.spot, status: u.status,
  admin: !!u.is_admin, mustChange: !!u.must_change });
const MONTH = 30 * 864e5;
const timeNow = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(Date.now());

// the admin account comes from the environment, never from the signup form
const { ADMIN_PHONE, ADMIN_PASSWORD } = process.env;
if (ADMIN_PHONE || ADMIN_PASSWORD) {
  if (!/^\d{10}$/.test(ADMIN_PHONE || '') || (ADMIN_PASSWORD || '').length < 10) {
    console.error('ADMIN_PHONE must be 10 digits and ADMIN_PASSWORD at least 10 characters.'); process.exit(1);
  }
  const u = one('SELECT * FROM users WHERE phone=?', ADMIN_PHONE);
  if (u && !u.is_admin) { console.error('ADMIN_PHONE already belongs to a student account. Use another number.'); process.exit(1); }
  if (!u) run("INSERT INTO users(name,phone,pass,role,is_admin) VALUES('Admin',?,?,'hosteller',1)", ADMIN_PHONE, hash(ADMIN_PASSWORD));
  else if (!checkPw(ADMIN_PASSWORD, u.pass)) {
    run('UPDATE users SET pass=? WHERE id=?', hash(ADMIN_PASSWORD), u.id);
    run('DELETE FROM sessions WHERE user_id=?', u.id);
  }
} else console.warn('No admin set. New accounts stay pending until you set ADMIN_PHONE and ADMIN_PASSWORD.');

// a copy of the database at start and every 6 hours, keeping the newest 14
function backup() {
  if (DB_FILE === ':memory:') return;
  try {
    const dir = path.join(DATA, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    db.prepare('VACUUM INTO ?').run(file);
    fs.readdirSync(dir).filter(f => f.startsWith('backup-')).sort().slice(0, -14).forEach(f => fs.unlinkSync(path.join(dir, f)));
  } catch (e) { console.error('Backup failed:', e.message); }
}
backup();
setInterval(backup, 6 * 36e5).unref();

function closeOldOrders() {
  // unanswered requests from past days are declined
  run("UPDATE orders SET status='declined' WHERE status='requested' AND dish_id IN (SELECT id FROM dishes WHERE day<?)", dayStr());
}

function blockUser(id) {
  run("UPDATE users SET status='blocked' WHERE id=?", id);
  run('DELETE FROM sessions WHERE user_id=?', id);
  run('UPDATE dishes SET open=0 WHERE seller_id=?', id);
  const open = all(`SELECT o.id, o.qty, o.dish_id FROM orders o JOIN dishes d ON d.id=o.dish_id
    WHERE (o.buyer_id=? OR d.seller_id=?) AND o.status IN ('requested','accepted','ready')`, id, id);
  for (const o of open) {
    run("UPDATE orders SET status='cancelled' WHERE id=?", o.id);
    run('UPDATE dishes SET qty=qty+? WHERE id=?', o.qty, o.dish_id);
  }
}

function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO sessions(token,user_id,created) VALUES(?,?,?)', token, userId, Date.now());
  const secure = PROD ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure}`);
}
const tokenOf = req => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];

const DISH_SQL = `SELECT d.*, u.name seller,
  (SELECT ROUND(AVG(o.stars),1) FROM orders o JOIN dishes x ON x.id=o.dish_id WHERE x.seller_id=u.id AND o.stars IS NOT NULL) rating
  FROM dishes d JOIN users u ON u.id=d.seller_id`;

const ORDER_SQL = `SELECT o.*, d.title, d.photo, d.veg, d.day, d.time, d.place, d.seller_id,
  s.name seller, b.name buyer FROM orders o JOIN dishes d ON d.id=o.dish_id
  JOIN users s ON s.id=d.seller_id JOIN users b ON b.id=o.buyer_id`;

function myOrder(id, user) {
  const o = one(`${ORDER_SQL} WHERE o.id=?`, id);
  must(o && (o.buyer_id === user.id || o.seller_id === user.id), 'Order not found', 404);
  return o;
}

// who may move an order from which state to which
const MOVES = {
  accepted: { by: 'seller', from: ['requested'] },
  declined: { by: 'seller', from: ['requested', 'accepted', 'ready'] },
  ready: { by: 'seller', from: ['accepted'] },
  completed: { by: 'seller', from: ['ready'] },
  cancelled: { by: 'buyer', from: ['requested'] },
};

const routes = [
  ['POST', /^\/api\/signup$/, false, ({ body, res }) => {
    must(!INVITE || body.invite === INVITE, 'Wrong college invite code');
    const name = text(body.name, 'Name', 40, 2);
    const phone = text(body.phone, 'Phone', 10, 10);
    must(/^\d{10}$/.test(phone), 'Phone must be 10 digits');
    const pw = text(body.password, 'Password', 100, 6);
    must(['hosteller', 'dayscholar'].includes(body.role), 'Choose hosteller or day scholar');
    const spot = text(body.spot, 'Hostel block or pickup spot', 60, 0);
    const roll = text(body.roll, 'College roll number', 30, 3);
    const fssai = text(body.fssai, 'FSSAI number', 14, 0);
    must(!fssai || /^\d{14}$/.test(fssai), 'FSSAI number must be 14 digits');
    must(body.agree, 'Please accept the rules');
    must(!one('SELECT 1 FROM users WHERE phone=?', phone), 'This phone number already has an account');
    must(one("SELECT COUNT(*) n FROM users WHERE status='pending'").n < 300, 'Too many accounts are waiting. Try again later.', 429);
    const r = run("INSERT INTO users(name,phone,pass,role,spot,roll,fssai,status) VALUES(?,?,?,?,?,?,?,'pending')",
      name, phone, hash(pw), body.role, spot, roll, fssai);
    startSession(res, r.lastInsertRowid);
    return publicUser(one('SELECT * FROM users WHERE id=?', r.lastInsertRowid));
  }],
  ['POST', /^\/api\/login$/, false, ({ body, res }) => {
    const phone = String(body.phone ?? '');
    const a = attempts.get(phone);
    must(!a || a.n < 5 || Date.now() > a.until, 'Too many tries. Wait 10 minutes.', 429);
    const u = one('SELECT * FROM users WHERE phone=?', phone);
    if (!u || !checkPw(String(body.password ?? ''), u.pass)) {
      attempts.set(phone, { n: (a && Date.now() < a.until ? a.n : 0) + 1, until: Date.now() + 6e5 });
      throw new Fail('Wrong phone number or password', 401);
    }
    attempts.delete(phone);
    must(u.status !== 'blocked', 'This account is blocked. Contact the admin.', 403);
    startSession(res, u.id);
    return publicUser(u);
  }],
  ['POST', /^\/api\/logout$/, true, ({ req }) => { run('DELETE FROM sessions WHERE token=?', tokenOf(req)); return {}; }],
  ['GET', /^\/api\/me$/, false, ({ user }) => ({
    user: user ? publicUser(user) : null, needsInvite: !!INVITE, today: dayStr(), tomorrow: dayStr(1) })],

  ['GET', /^\/api\/dishes$/, true, ({ user }) => user.role === 'hosteller'
    ? all(`${DISH_SQL} WHERE d.open=1 AND u.status='active' AND (d.day>? OR (d.day=? AND d.time>?)) ORDER BY d.day, d.id DESC`,
      dayStr(), dayStr(), timeNow())
    : all(`${DISH_SQL} WHERE d.seller_id=? AND d.day>=? ORDER BY d.day, d.id DESC`, user.id, dayStr())],
  ['POST', /^\/api\/dishes$/, true, ({ user, body }) => {
    must(user.role === 'dayscholar', 'Only day scholars can sell', 403);
    const photo = body.photo || null;
    must(!photo || (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo) && photo.length < 400000),
      'Photo must be a small JPG, PNG or WebP');
    must(['today', 'tomorrow'].includes(body.day), 'Choose today or tomorrow');
    must(/^([01]\d|2[0-3]):[0-5]\d$/.test(body.time), 'Choose a pickup time');
    must(body.day !== 'today' || body.time > timeNow(), 'That pickup time has already passed');
    const r = run('INSERT INTO dishes(seller_id,title,about,price,qty,veg,day,time,place,photo) VALUES(?,?,?,?,?,?,?,?,?,?)',
      user.id, text(body.title, 'Dish name', 60, 3), text(body.about, 'Description', 200, 0),
      int(body.price, 'Price', 10, 500), int(body.qty, 'Tiffins', 1, 20), body.veg ? 1 : 0,
      dayStr(body.day === 'tomorrow' ? 1 : 0), body.time, text(body.place, 'Pickup place', 60, 2), photo);
    return { id: Number(r.lastInsertRowid) };
  }],
  ['POST', /^\/api\/dishes\/(\d+)\/toggle$/, true, ({ user, id }) => {
    const r = run('UPDATE dishes SET open=1-open WHERE id=? AND seller_id=?', id, user.id);
    must(r.changes, 'Dish not found', 404);
    return {};
  }],

  ['GET', /^\/api\/orders$/, true, ({ user }) => closeOldOrders() ||
    all(`${ORDER_SQL} WHERE o.buyer_id=? OR d.seller_id=? ORDER BY o.id DESC LIMIT 100`, user.id, user.id)],
  ['POST', /^\/api\/orders$/, true, ({ user, body }) => {
    must(user.role === 'hosteller', 'Only hostellers can order', 403);
    const qty = int(body.qty, 'Quantity', 1, 5);
    const note = text(body.note, 'Note', 150, 0);
    const d = one('SELECT * FROM dishes WHERE id=? AND open=1 AND day>=?', Number(body.dishId), dayStr());
    must(d && (d.day > dayStr() || d.time > timeNow()), 'This tiffin is no longer available', 404);
    // the WHERE clause stops two people buying the last tiffin
    must(run('UPDATE dishes SET qty=qty-? WHERE id=? AND qty>=?', qty, d.id, qty).changes, 'Not enough tiffins left', 409);
    const r = run('INSERT INTO orders(dish_id,buyer_id,qty,total,note,created) VALUES(?,?,?,?,?,?)',
      d.id, user.id, qty, qty * d.price, note, Date.now());
    return { id: Number(r.lastInsertRowid) };
  }],
  ['POST', /^\/api\/orders\/(\d+)\/status$/, true, ({ user, id, body }) => {
    const o = myOrder(id, user);
    const move = Object.hasOwn(MOVES, body.status) && MOVES[body.status];
    must(move, 'Unknown status');
    must((move.by === 'seller' ? o.seller_id : o.buyer_id) === user.id, 'Not allowed', 403);
    must(move.from.includes(o.status), 'This order has already changed. Refresh and try again.', 409);
    run('UPDATE orders SET status=? WHERE id=?', body.status, o.id);
    if (['declined', 'cancelled'].includes(body.status)) run('UPDATE dishes SET qty=qty+? WHERE id=?', o.qty, o.dish_id);
    return {};
  }],
  ['POST', /^\/api\/orders\/(\d+)\/rate$/, true, ({ user, id, body }) => {
    const o = myOrder(id, user);
    must(o.buyer_id === user.id && o.status === 'completed' && !o.stars, 'You cannot rate this order', 403);
    run('UPDATE orders SET stars=? WHERE id=?', int(body.stars, 'Rating', 1, 5), o.id);
    return {};
  }],
  ['GET', /^\/api\/orders\/(\d+)\/messages$/, true, ({ user, id }) => {
    myOrder(id, user);
    return all('SELECT user_id, body, created FROM messages WHERE order_id=? ORDER BY id', id);
  }],
  ['POST', /^\/api\/orders\/(\d+)\/messages$/, true, ({ user, id, body }) => {
    myOrder(id, user);
    run('INSERT INTO messages(order_id,user_id,body,created) VALUES(?,?,?,?)', id, user.id, text(body.body, 'Message', 300), Date.now());
    return {};
  }],
  ['POST', /^\/api\/password$/, true, ({ req, user, body }) => {
    must(checkPw(String(body.current ?? ''), user.pass), 'Current password is wrong', 403);
    const next = text(body.next, 'New password', 100, user.is_admin ? 10 : 6);
    must(!user.is_admin, 'Change the admin password with ADMIN_PASSWORD on the server');
    must(next !== body.current, 'Choose a different password');
    run('UPDATE users SET pass=?, must_change=0 WHERE id=?', hash(next), user.id);
    run('DELETE FROM sessions WHERE user_id=? AND token<>?', user.id, tokenOf(req));
    return {};
  }],
  ['POST', /^\/api\/orders\/(\d+)\/report$/, true, ({ user, id, body }) => {
    myOrder(id, user);
    must(!one('SELECT 1 FROM reports WHERE order_id=? AND user_id=? AND done=0', id, user.id), 'You already reported this order');
    run('INSERT INTO reports(order_id,user_id,reason,created) VALUES(?,?,?,?)', id, user.id, text(body.reason, 'Reason', 300, 5), Date.now());
    return {};
  }],

  ['GET', /^\/api\/admin$/, 'admin', () => ({
    users: all(`SELECT id,name,phone,role,spot,roll,fssai,status FROM users WHERE is_admin=0
      ORDER BY status='pending' DESC, id DESC`),
    reports: all(`SELECT r.id, r.reason, o.id order_id, d.title, by_.name reporter,
      b.id buyer_id, b.name buyer, s.id seller_id, s.name seller
      FROM reports r JOIN orders o ON o.id=r.order_id JOIN dishes d ON d.id=o.dish_id
      JOIN users by_ ON by_.id=r.user_id JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=d.seller_id
      WHERE r.done=0 ORDER BY r.id`).map(r => ({ ...r, chat: all(
        'SELECT u.name, m.body FROM messages m JOIN users u ON u.id=m.user_id WHERE order_id=? ORDER BY m.id', r.order_id) })),
  })],
  ['POST', /^\/api\/admin\/users\/(\d+)$/, 'admin', ({ id, body }) => {
    const u = one('SELECT * FROM users WHERE id=? AND is_admin=0', id);
    must(u, 'User not found', 404);
    if (body.action === 'approve') run("UPDATE users SET status='active' WHERE id=?", id);
    else if (body.action === 'block') blockUser(id);
    else if (body.action === 'reset') {
      const temp = crypto.randomBytes(6).toString('base64url');
      run('UPDATE users SET pass=?, must_change=1 WHERE id=?', hash(temp), id);
      run('DELETE FROM sessions WHERE user_id=?', id);
      attempts.delete(u.phone);
      return { temp };
    } else throw new Fail('Unknown action');
    return {};
  }],
  ['POST', /^\/api\/admin\/reports\/(\d+)$/, 'admin', ({ id }) => { run('UPDATE reports SET done=1 WHERE id=?', id); return {}; }],
];

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const PUBLIC = path.join(__dirname, 'public');

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 500000) { reject(new Fail('Upload is too large', 413)); req.destroy(); } });
    req.on('end', () => {
      try { const b = data ? JSON.parse(data) : {}; resolve(b && typeof b === 'object' ? b : {}); }
      catch { reject(new Fail('Bad request')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'");
  if (PROD) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  const url = req.url.split('?')[0];
  try {
    if (url.startsWith('/api/')) {
      // only our own pages send JSON, which blocks cross-site form posts
      must(req.method !== 'POST' || req.headers['content-type']?.startsWith('application/json'), 'Bad request', 415);
      for (const [method, pattern, needsLogin, handler] of routes) {
        const m = req.method === method && pattern.exec(url);
        if (!m) continue;
        const token = tokenOf(req);
        const user = token && one(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
          WHERE s.token=? AND s.created>? AND u.status<>'blocked'`, token, Date.now() - MONTH);
        must(!needsLogin || user, 'Please log in', 401);
        // signing out and changing a password work for every logged in user
        if (needsLogin && !url.endsWith('/logout') && !url.endsWith('/password')) {
          must(!user.must_change, 'Set a new password first', 403);
          must(needsLogin !== 'admin' || user.is_admin, 'Not allowed', 403);
          must(needsLogin === 'admin' || (!user.is_admin && user.status === 'active'), 'Your account is waiting for approval', 403);
        }
        const body = method === 'POST' ? await readBody(req) : {};
        const out = handler({ req, res, user, body, id: Number(m[1]) });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(out));
      }
      throw new Fail('Not found', 404);
    }
    if (url === '/healthz') return res.end('ok');
    const file = path.join(PUBLIC, url === '/' ? 'index.html' : url);
    must(file.startsWith(PUBLIC + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile(), 'Not found', 404);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    if (!(e instanceof Fail)) console.error(e);
    res.writeHead(e.code && e instanceof Fail ? e.code : 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e instanceof Fail ? e.message : 'Something went wrong' }));
  }
});

server.listen(PORT, () => console.log(`CampusDhabba running at http://localhost:${PORT}`));
