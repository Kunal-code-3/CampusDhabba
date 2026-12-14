const $app = document.getElementById('app'), $sheet = document.getElementById('sheet'), $toast = document.getElementById('toast');
let admin = { users: [], reports: [] };
let me = null, info = {}, tab = 'home', dishes = [], orders = [], filter = 'all', query = '', snapshot = '', chatTimer;

// Builds DOM nodes. Text is never parsed as HTML, so user input cannot inject scripts.
function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n[k] = v;
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter(x => x !== null && x !== false && x !== undefined));
  return n;
}
const btn = (label, onclick, cls = '') => h('button', { type: 'button', className: cls, onclick }, label);

async function api(path, body) {
  const res = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && me) { me = null; $sheet.close(); auth(); }
    throw new Error(data.error);
  }
  return data;
}
let toastTimer;
function toast(msg) {
  $toast.textContent = msg; $toast.className = 'show';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $toast.className = '', 3000);
}
// Runs an action, shows errors, then reloads data
const act = async (fn, done) => {
  try { await fn(); if (done) toast(done); } catch (e) { toast(e.message); }
  await refresh(true);
};

const when = d => d.day === info.today ? 'Today' : d.day === info.tomorrow ? 'Tomorrow' : d.day;
const clock = t => { const [H, m] = t.split(':').map(Number); return `${H % 12 || 12}:${String(m).padStart(2, '0')} ${H < 12 ? 'am' : 'pm'}`; };
const vegMark = v => h('span', { className: 'veg' + (v ? '' : ' non'), title: v ? 'Veg' : 'Non-veg' });
const photo = (d, tag) => h('div', { className: 'photo' }, d.photo && h('img', { src: d.photo, alt: d.title }), tag && h('span', { className: 'tag' }, tag));
const empty = msg => h('div', { className: 'empty' }, msg);

/* ---------- shared bits ---------- */
// Follows the phone or laptop setting until the user picks one
let theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
try { theme = localStorage.getItem('theme') || theme; } catch {}
document.documentElement.dataset.theme = theme;
const themeButton = () => h('button', { type: 'button', className: 'theme', onclick: e => {
  theme = theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('theme', theme); } catch {}
  e.currentTarget.textContent = theme === 'dark' ? '☀ Light' : '☾ Dark';
} }, theme === 'dark' ? '☀ Light' : '☾ Dark');
const logo = () => h('span', { className: 'logo' }, h('img', { src: '/icon.svg', alt: '' }), 'CampusDhabba');
const mascot = () => h('img', { className: 'peek', src: '/mascot.svg', alt: 'A smiling tiffin box' });

/* ---------- welcome page ---------- */
function landing() {
  const step = (title, body) => h('article', { className: 'card' }, h('div', { className: 'body' }, h('h3', {}, title), h('p', { className: 'hand' }, body)));
  $app.replaceChildren(
    h('header', {}, h('div', { className: 'bar' }, logo(), h('div', { className: 'row' }, themeButton(), btn('Log in', () => auth('login'), 'primary')))),
    h('main', {},
      h('div', { className: 'hero' },
        h('h1', { className: 'big' }, 'Tiffins for hungry hostellers'),
        h('button', { type: 'button', className: 'primary cta', onclick: () => auth('signup', 'hosteller') }, 'Get your tiffin'),
        btn('I want to sell mine', () => auth('signup', 'dayscholar')),
        h('p', { className: 'hand' }, 'Say hi to your lunch ↓'),
        mascot()),
      h('div', { className: 'how' },
        step('1. Someone cooks', 'A day scholar posts what is coming from home and picks the price.'),
        step('2. You order', 'Choose your tiffin and chat with your classmate.'),
        step('3. Pick up and eat', 'Meet on campus, pay by cash or UPI, and enjoy.'))));
  scrollTo(0, 0);
}

/* ---------- login and signup ---------- */
function auth(mode = 'welcome', role = 'hosteller', keep = {}) {
  if (mode === 'welcome') return landing();
  const signup = mode === 'signup';
  const field = (label, name, attrs = {}) => h('label', {}, label, h('input', { name, id: name, value: keep[name] || '', required: true, ...attrs }));
  const form = h('form', {},
    signup && field('Your name', 'name'),
    field('Phone number', 'phone', { inputMode: 'numeric', maxLength: 10, pattern: '\\d{10}', title: '10 digit phone number' }),
    field('Password', 'password', { type: 'password', minLength: 6 }),
    signup && field(role === 'hosteller' ? 'Hostel block' : 'Usual pickup spot', 'spot', { required: false }),
    signup && field('College roll number', 'roll', { maxLength: 30, minLength: 3 }),
    signup && role === 'dayscholar' && field('FSSAI registration number (14 digits, if you have it)', 'fssai', { required: false, inputMode: 'numeric', maxLength: 14, pattern: '\\d{14}' }),
    signup && info.needsInvite && field('College invite code', 'invite'),
    signup && h('label', { className: 'check' }, h('input', { type: 'checkbox', name: 'agree', required: true }),
      h('span', {}, 'I accept the ', h('a', { href: '/rules.html', target: '_blank' }, 'rules and privacy note'))),
    h('button', { className: 'primary' }, signup ? 'Create account' : 'Log in'));
  form.onsubmit = async e => {
    e.preventDefault();
    try {
      me = await api(mode, { ...Object.fromEntries(new FormData(form)), role });
      tab = 'home'; snapshot = ''; refresh(true);
    } catch (err) { toast(err.message); }
  };
  const roleBtn = (value, title, sub) => h('button', { type: 'button', 'aria-pressed': String(role === value),
    onclick: () => auth(mode, value, Object.fromEntries(new FormData(form))) }, title, h('small', {}, sub));
  $app.replaceChildren(h('div', { className: 'auth' },
    h('div', { className: 'row' }, btn('← Back', () => auth(), 'link'), themeButton()),
    h('h1', { className: 'big' }, signup ? 'Join the table' : 'Welcome back'),
    signup && h('div', { className: 'roles' }, roleBtn('hosteller', 'Hosteller', 'I want to buy'), roleBtn('dayscholar', 'Day scholar', 'I want to sell')),
    form,
    !signup && h('p', { className: 'hand' }, 'Forgot your password? Ask your campus admin to reset it.'),
    btn(signup ? 'I already have an account' : 'New here? Create an account', () => auth(signup ? 'login' : 'signup'), 'link')));
}

/* ---------- main screen ---------- */
async function signOut() {
  try { await api('logout', {}); } catch {}
  me = null; snapshot = ''; auth();
}
// shown to new accounts until the admin approves them
function waiting() {
  $app.replaceChildren(h('div', { className: 'auth' }, h('div', { className: 'row' }, logo(), themeButton()),
    mascot(), h('h1', { className: 'big' }, 'Almost there'),
    h('p', { className: 'hand' }, 'Your account is waiting for the campus admin to approve it. This page updates by itself.'),
    btn('Log out', signOut)));
}
function passwordForm(forced) {
  const field = (label, name, attrs) => h('label', {}, label, h('input', { name, id: name, type: 'password', required: true, ...attrs }));
  const form = h('form', {}, field(forced ? 'Temporary password' : 'Current password', 'current', {}), field('New password', 'next', { minLength: 6 }),
    h('button', { className: 'primary' }, 'Save password'));
  form.onsubmit = async e => {
    e.preventDefault();
    try {
      await api('password', Object.fromEntries(new FormData(form)));
      toast('Password changed');
      if (forced) { me.mustChange = false; snapshot = ''; refresh(true); } else $sheet.close();
    } catch (err) { toast(err.message); }
  };
  return form;
}

async function refresh(force) {
  if (!me) return;
  try {
    info = await api('me');
    if (!info.user) { me = null; $sheet.close(); return auth(); }
    const changed = info.user.status !== me.status || info.user.mustChange !== me.mustChange;
    me = info.user;
    if (me.mustChange) {
      if (force || changed || !document.getElementById('next')) $app.replaceChildren(h('div', { className: 'auth' },
        h('h1', { className: 'big' }, 'New password'), passwordForm(true), btn('Log out', signOut)));
      return;
    }
    if (me.admin) {
      const data = await api('admin'), next = JSON.stringify(data);
      if (force || next !== snapshot) { admin = data; snapshot = next; renderAdmin(); }
      return;
    }
    if (me.status !== 'active') { if (force || changed) waiting(); return; }
    const [d, o] = await Promise.all([api('dishes'), api('orders')]);
    const next = JSON.stringify([d, o, info.today]);
    if (!force && next === snapshot) return;
    dishes = d; orders = o; snapshot = next;
    render();
  } catch (e) { if (me) toast('Cannot reach the server. Retrying.'); }
}

function render() {
  const seller = me.role === 'dayscholar';
  const live = orders.filter(o => ['requested', 'accepted', 'ready'].includes(o.status)).length;
  const tabs = seller ? [['home', 'Dashboard'], ['add', 'Sell tiffin'], ['orders', 'Orders']] : [['home', 'Explore'], ['orders', 'My orders']];
  const nav = h('nav', { className: 'tabs' }, tabs.map(([id, label]) => {
    const b = btn(label, () => { tab = id; render(); scrollTo(0, 0); });
    if (id === 'orders' && live) b.append(h('span', { className: 'badge' }, live));
    if (tab === id) b.setAttribute('aria-current', 'page');
    return b;
  }));
  const header = h('header', {}, h('div', { className: 'bar' }, logo(), nav,
    h('div', { className: 'row' }, h('span', { className: 'mute' }, me.name.split(' ')[0]), themeButton(),
      btn('Password', () => openSheet(h('div', { className: 'body' }, h('div', { className: 'row' }, h('h2', {}, 'Change password'), btn('Close', () => $sheet.close(), 'link')), passwordForm())), 'link'),
      btn('Log out', signOut, 'link'))));
  // keep a half-filled "sell" form when new data arrives
  if (tab === 'add' && document.getElementById('sellForm')) { $app.querySelector('header').replaceWith(header); return; }
  const page = tab === 'orders' ? ordersPage() : tab === 'add' ? sellPage() : seller ? dashboard() : explore();
  const focused = document.activeElement?.id === 'search';
  $app.replaceChildren(header, h('main', {}, page));
  if (focused) document.getElementById('search').focus();
}

/* ---------- hosteller ---------- */
function explore() {
  const grid = h('div', { className: 'grid' });
  const draw = () => {
    const q = query.toLowerCase();
    const list = dishes.filter(d => (d.title + ' ' + d.seller).toLowerCase().includes(q))
      .filter(d => filter === 'all' || (filter === 'veg' && d.veg) || (filter === 'non' && !d.veg) || (filter === 'cheap' && d.price <= 60) || (filter === 'today' && d.day === info.today));
    grid.replaceChildren(...(list.length ? list.map(dishCard) : [empty('No tiffins match right now. Day scholars usually post the evening before.')]));
  };
  const chips = h('div', { className: 'chips' }, [['all', 'All'], ['today', 'Today'], ['veg', 'Veg'], ['non', 'Non-veg'], ['cheap', '₹60 and under']]
    .map(([id, label]) => h('button', { type: 'button', 'aria-pressed': String(filter === id), onclick: () => { filter = id; render(); } }, label)));
  draw();
  return [h('div', { className: 'hero' }, h('h1', { className: 'big' }, `What's for lunch, ${me.name.split(' ')[0]}?`), h('p', { className: 'hand' }, 'Home food from day scholars on your campus ↓'),
    h('input', { id: 'search', type: 'search', placeholder: 'Search rajma, paratha, or a name', 'aria-label': 'Search', value: query, oninput: e => { query = e.target.value; draw(); } })),
    chips, grid];
}
function dishCard(d) {
  const b = btn(d.qty ? 'Add' : 'Sold out', () => orderSheet(d), 'primary');
  b.disabled = !d.qty;
  return h('article', { className: 'card' }, photo(d, `${when(d)}, ${clock(d.time)}`),
    h('div', { className: 'body' },
      h('div', { className: 'row' }, h('h3', {}, vegMark(d.veg), d.title), d.rating ? h('span', { className: 'star' }, `★ ${d.rating}`) : h('span', { className: 'mute' }, 'New cook')),
      d.about && h('p', { className: 'mute' }, d.about),
      h('p', { className: 'mute' }, `By ${d.seller} · ${d.place} · ${d.qty} left`),
      h('div', { className: 'row' }, h('span', { className: 'price' }, `₹${d.price}`), b)));
}
function orderSheet(d) {
  let qty = 1;
  const max = Math.min(d.qty, 5);
  const count = h('b', {}, '1'), place = h('button', { className: 'primary' }, `Place order · ₹${d.price}`);
  const step = n => () => { qty = Math.min(max, Math.max(1, qty + n)); count.textContent = qty; place.textContent = `Place order · ₹${qty * d.price}`; };
  const note = h('input', { id: 'note', maxLength: 150, placeholder: 'Less spicy, no onion…' });
  const form = h('form', { className: 'body' },
    h('div', { className: 'row' }, h('h2', {}, d.title), btn('Close', () => $sheet.close(), 'link')),
    h('p', { className: 'mute' }, `Pickup ${when(d).toLowerCase()} at ${clock(d.time)}, ${d.place}. Pay ${d.seller} by cash or UPI at pickup.`),
    h('div', { className: 'row' }, h('span', {}, 'Tiffins'), h('div', { className: 'row' }, btn('−', step(-1)), count, btn('+', step(1)))),
    h('label', {}, 'Note for the cook (tell them about allergies)', note),
    place);
  form.onsubmit = e => {
    e.preventDefault(); place.disabled = true;
    act(async () => { await api('orders', { dishId: d.id, qty, note: note.value }); $sheet.close(); tab = 'orders'; }, 'Order sent to ' + d.seller)
      .finally(() => place.disabled = false);
  };
  openSheet(form);
}

/* ---------- day scholar ---------- */
function dashboard() {
  const done = orders.filter(o => o.status === 'completed');
  const stat = (v, label) => h('div', { className: 'stat' }, h('b', {}, v), h('span', { className: 'mute' }, label));
  return [h('h1', {}, `Your kitchen`),
    h('div', { className: 'stats' }, stat('₹' + done.reduce((s, o) => s + o.total, 0), 'Earned'),
      stat(orders.filter(o => o.status === 'requested').length, 'New requests'), stat(done.length, 'Delivered')),
    h('div', { className: 'row' }, h('h2', {}, 'Your listings'), btn('Sell a tiffin', () => { tab = 'add'; render(); }, 'primary')),
    h('div', { className: 'grid' }, dishes.length ? dishes.map(d => h('article', { className: 'card' }, photo(d, `${when(d)}, ${clock(d.time)}`),
      h('div', { className: 'body' }, h('h3', {}, vegMark(d.veg), d.title),
        h('p', { className: 'mute' }, `₹${d.price} · ${d.qty} left · ${d.open ? 'Visible to hostellers' : 'Hidden'}`),
        btn(d.open ? 'Stop selling' : 'Sell again', () => act(() => api(`dishes/${d.id}/toggle`, {})))))) : empty('Nothing listed yet. Post what you can bring today or tomorrow.'))];
}
// Shrinks a phone photo before upload
async function shrink(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 800 / Math.max(img.width, img.height));
  const c = h('canvas', { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.75);
}
function sellPage() {
  const field = (label, name, attrs = {}) => h('label', {}, label, h('input', { name, id: name, required: true, ...attrs }));
  const file = h('input', { type: 'file', accept: 'image/*', id: 'photo' });
  const submit = h('button', { className: 'primary' }, 'Publish tiffin');
  const form = h('form', { id: 'sellForm' },
    field('Dish name', 'title', { minLength: 3, maxLength: 60, placeholder: 'Rajma chawal with salad' }),
    field('What comes in it', 'about', { required: false, maxLength: 200, placeholder: '2 rotis, sabzi, rice. Contains dairy.' }),
    h('div', { className: 'two' }, field('Your price (₹)', 'price', { type: 'number', min: 10, max: 500 }), field('How many tiffins', 'qty', { type: 'number', min: 1, max: 20, value: 1 })),
    h('div', { className: 'two' }, h('label', {}, 'Day', h('select', { name: 'day', id: 'day' }, h('option', { value: 'tomorrow' }, 'Tomorrow'), h('option', { value: 'today' }, 'Today'))),
      field('Pickup time', 'time', { type: 'time', value: '13:00' })),
    field('Pickup place', 'place', { value: me.spot, placeholder: 'Library gate', maxLength: 60 }),
    h('label', {}, 'Type', h('select', { name: 'veg', id: 'veg' }, h('option', { value: '1' }, 'Veg'), h('option', { value: '' }, 'Non-veg'))),
    h('label', {}, 'Photo (optional)', file),
    submit);
  form.onsubmit = async e => {
    e.preventDefault(); submit.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(form));
      if (file.files[0]) data.photo = await shrink(file.files[0]);
      await api('dishes', data);
      tab = 'home'; toast('Your tiffin is live'); await refresh(true); scrollTo(0, 0);
    } catch (err) { toast(err.message); } finally { submit.disabled = false; }
  };
  return [h('h1', {}, 'Sell a tiffin'), h('div', { className: 'card' }, h('div', { className: 'body' }, form))];
}

/* ---------- orders and chat ---------- */
function ordersPage() {
  if (!orders.length) return [h('h1', {}, 'Orders'), empty(me.role === 'hosteller' ? 'No orders yet. Pick a tiffin from Explore.' : 'No orders yet. They show up here as hostellers order.')];
  return [h('h1', {}, 'Orders'), h('div', { className: 'grid' }, orders.map(orderCard))];
}
function orderCard(o) {
  const selling = o.seller_id === me.id;
  const move = (status, label, cls) => btn(label, () => act(() => api(`orders/${o.id}/status`, { status })), cls);
  const flow = ['requested', 'accepted', 'ready', 'completed'], at = flow.indexOf(o.status);
  const actions = [];
  if (selling && o.status === 'requested') actions.push(move('accepted', 'Accept', 'primary'), move('declined', 'Decline'));
  if (selling && o.status === 'accepted') actions.push(move('ready', 'Food is ready', 'primary'));
  if (selling && o.status === 'ready') actions.push(move('completed', 'Handed over and paid', 'primary'));
  if (selling && ['accepted', 'ready'].includes(o.status)) actions.push(move('declined', "Can't deliver"));
  if (!selling && o.status === 'requested') actions.push(move('cancelled', 'Cancel order'));
  if (!selling && o.status === 'completed' && !o.stars)
    actions.push(h('span', {}, 'Rate it:'), ...[1, 2, 3, 4, 5].map(n => h('button', { type: 'button', 'aria-label': `${n} stars`,
      onclick: () => act(() => api(`orders/${o.id}/rate`, { stars: n }), 'Thanks for rating') }, `${n}★`)));
  return h('article', { className: 'card' }, h('div', { className: 'body' },
    h('div', { className: 'row' }, h('h3', {}, vegMark(o.veg), `${o.qty} × ${o.title}`), h('span', { className: 'status' }, o.status)),
    h('p', { className: 'mute' }, `${selling ? 'For ' + o.buyer : 'From ' + o.seller} · ${when(o)}, ${clock(o.time)} · ${o.place}`),
    o.note && h('p', {}, 'Note: ' + o.note),
    at >= 0 && h('div', { className: 'steps' }, ['Sent', 'Accepted', 'Ready', 'Picked up'].map((s, i) => h('span', { className: i <= at ? 'on' : '' }, s))),
    o.stars && h('p', { className: 'mute' }, `Rated ${o.stars} ★`),
    h('div', { className: 'row' }, h('span', { className: 'price' }, `₹${o.total}`), btn('Chat', () => chat(o))),
    actions.length ? h('div', { className: 'row' }, actions) : null,
    btn('Report a problem', () => report(o), 'link')));
}
function report(o) {
  const reason = h('textarea', { id: 'reason', required: true, minLength: 5, maxLength: 300, rows: 4 });
  const form = h('form', { className: 'body' }, h('div', { className: 'row' }, h('h2', {}, 'Report a problem'), btn('Close', () => $sheet.close(), 'link')),
    h('label', {}, 'What happened? The admin will see this and the chat for this order.', reason), h('button', { className: 'primary' }, 'Send report'));
  form.onsubmit = async e => {
    e.preventDefault();
    try { await api(`orders/${o.id}/report`, { reason: reason.value }); $sheet.close(); toast('Report sent to the admin'); } catch (err) { toast(err.message); }
  };
  openSheet(form);
}

/* ---------- admin ---------- */
function renderAdmin() {
  const send = (id, action) => act(() => api(`admin/users/${id}`, { action }));
  const block = u => () => { if (confirm(`Block ${u.name}? Their open orders will be cancelled.`)) send(u.id, 'block'); };
  const reset = u => async () => {
    if (!confirm(`Reset the password for ${u.name}? First check that it is really them asking.`)) return;
    try {
      const { temp } = await api(`admin/users/${u.id}`, { action: 'reset' });
      openSheet(h('div', { className: 'body' }, h('h2', {}, 'Temporary password'), h('p', {}, `Give this to ${u.name}. It is shown only once.`),
        h('p', { className: 'price' }, temp), btn('Done', () => $sheet.close(), 'primary')));
    } catch (e) { toast(e.message); }
  };
  const userCard = u => h('article', { className: 'card' }, h('div', { className: 'body' },
    h('div', { className: 'row' }, h('h3', {}, u.name), h('span', { className: 'status' }, u.status)),
    h('p', { className: 'mute' }, `${u.role === 'dayscholar' ? 'Day scholar' : 'Hosteller'} · Roll ${u.roll || 'not given'} · ${u.phone}`),
    u.role === 'dayscholar' && h('p', { className: 'mute' }, u.fssai ? `FSSAI ${u.fssai}` : 'No FSSAI number'),
    h('div', { className: 'row' }, u.status !== 'active' && btn(u.status === 'blocked' ? 'Unblock' : 'Approve', () => send(u.id, 'approve'), 'primary'),
      u.status !== 'blocked' && btn('Block', block(u)), btn('Reset password', reset(u)))));
  const reportCard = r => h('article', { className: 'card' }, h('div', { className: 'body' },
    h('h3', {}, r.title), h('p', {}, `${r.reporter} says: ${r.reason}`), h('p', { className: 'mute' }, `Seller ${r.seller} · Buyer ${r.buyer}`),
    r.chat.map(m => h('p', { className: 'mute' }, `${m.name}: ${m.body}`)),
    h('div', { className: 'row' }, btn('Block seller', block({ id: r.seller_id, name: r.seller })), btn('Block buyer', block({ id: r.buyer_id, name: r.buyer })),
      btn('Mark resolved', () => act(() => api(`admin/reports/${r.id}`, {})), 'primary'))));
  const search = h('input', { id: 'search', type: 'search', placeholder: 'Find by name, roll or phone', 'aria-label': 'Find a user', value: query });
  const list = h('div', { className: 'grid' });
  const draw = () => {
    const found = admin.users.filter(u => (u.name + u.roll + u.phone).toLowerCase().includes(query.toLowerCase()));
    list.replaceChildren(...(found.length ? found.map(userCard) : [empty('No students found.')]));
  };
  search.oninput = () => { query = search.value; draw(); };
  draw();
  const focused = document.activeElement?.id === 'search';
  $app.replaceChildren(h('header', {}, h('div', { className: 'bar' }, logo(), h('div', { className: 'row' }, themeButton(), btn('Log out', signOut, 'link')))),
    h('main', {},
      h('h2', {}, `Reports (${admin.reports.length})`),
      h('div', { className: 'grid' }, admin.reports.length ? admin.reports.map(reportCard) : empty('No open reports.')),
      h('h2', {}, `Students (${admin.users.filter(u => u.status === 'pending').length} waiting)`), search, list));
  if (focused) search.focus();
}

function openSheet(content) {
  clearInterval(chatTimer);
  $sheet.replaceChildren(content);
  $sheet.showModal();
}
$sheet.onclose = () => clearInterval(chatTimer);
function chat(o) {
  const log = h('div', { className: 'chat' }), input = h('input', { id: 'message', maxLength: 300, placeholder: 'Type a message', 'aria-label': 'Message', autocomplete: 'off', required: true });
  let count = -1;
  const load = async () => {
    try {
      const msgs = await api(`orders/${o.id}/messages`);
      if (msgs.length === count) return;
      count = msgs.length;
      log.replaceChildren(...(count ? msgs.map(m => h('div', { className: 'msg' + (m.user_id === me.id ? ' me' : '') }, m.body)) : [h('p', { className: 'mute' }, 'Say hello or ask about the food.')]));
      log.scrollTop = log.scrollHeight;
    } catch (e) { toast(e.message); }
  };
  const form = h('form', { className: 'send' }, input, h('button', { className: 'primary' }, 'Send'));
  form.onsubmit = async e => {
    e.preventDefault();
    try { await api(`orders/${o.id}/messages`, { body: input.value }); input.value = ''; load(); } catch (err) { toast(err.message); }
  };
  openSheet(h('div', { className: 'body' }, h('div', { className: 'row' }, h('h2', {}, `Chat with ${o.seller_id === me.id ? o.buyer : o.seller}`), btn('Close', () => $sheet.close(), 'link')), log, form));
  load(); chatTimer = setInterval(load, 3000);
}

(async () => {
  try { info = await api('me'); me = info.user; } catch { toast('Cannot reach the server'); }
  if (me) refresh(true); else auth();
  setInterval(() => { if (!document.hidden && !$sheet.open) refresh(false); }, 5000);
})();
