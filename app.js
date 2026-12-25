'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = p => p + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
const blank = () => ({ people: {}, unions: [], me: null, title: 'My family' });
const AVATAR_NAMES = { rosa: 'Grandmother with a white bun', grace: 'Grandmother with grey curls', henrik: 'Grandfather with a white beard', samuel: 'Grandfather with a moustache',
  marisol: 'Woman with long brown hair', folake: 'Woman with black wavy hair', anders: 'Man with curly hair and a beard', tunde: 'Man with glasses',
  ines: 'Girl with red braids', jon: 'Boy with blond hair', ife: 'Baby with a hair bow', kai: 'Baby with dark hair', placeholder: 'No drawing' };
const newPerson = () => ({ id: uid('p'), given: '', family: '', bornAs: '', birth: '', death: '', passed: false, bornIn: '', diedIn: '', livesIn: '', phone: '', email: '', story: '', source: '', photo: '', avatar: 'placeholder' });

let branch = null; // whose side of the family the tree is showing; null means everyone
const UPDATED = (document.querySelector('meta[name=updated]') || {}).content || '';
let db = blank(), tab = 'home', view = null, undo = null, search = '', groupBy = '';
const collapsed = new Set();
let mine = null; // holds the real tree while the demo is showing

/* ---------- storage (IndexedDB: stays on this device) ---------- */
let idb;
const openStore = () => new Promise((res, rej) => {
  const r = indexedDB.open('family-tree', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
const run = (mode, fn) => new Promise((res, rej) => {
  const t = idb.transaction('kv', mode), req = fn(t.objectStore('kv'));
  t.oncomplete = () => res(req.result);
  t.onerror = t.onabort = () => rej(t.error);
});
async function save() {
  mergeCouples(db);
  if (mine) return;
  try { await run('readwrite', s => s.put(db, 'tree')); }
  catch (e) { toast('That change could not be saved. Your phone may be out of space.'); }
}
const pref = (k, v) => {
  try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; }
};

/* ---------- small pieces ---------- */
const fullName = p => [p.given, p.family].filter(Boolean).join(' ') || 'Unnamed';
const years = p => {
  const short = s => { const y = yearOf(s); return y === 9999 ? s : String(y); };
  if (p.death) return (p.birth ? short(p.birth) : '?') + '–' + short(p.death);
  if (p.passed) return p.birth ? short(p.birth) + ', remembered' : 'Remembered';
  return p.birth ? 'b. ' + short(p.birth) : '';
};
/* The household someone was born into; for the oldest generation, the one they started. */
const ringColor = id => {
  const u = parentUnion(db, id) || unionsOf(db, id).find(x => x.partners.every(p => !parentUnion(db, p)));
  return u ? `var(--b${u.color})` : 'var(--line-strong)';
};
function face(p, cls = '') {
  const style = `style="--ring:${ringColor(p.id)}"`;
  if (p.photo) return `<img class="face ${cls}" ${style} src="${p.photo}" alt="">`;
  return `<svg class="face ${cls}" ${style} viewBox="0 0 120 120" aria-hidden="true"><use href="#av-${p.avatar}"/></svg>`;
}
let toastTimer;
function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button data-act="${action}">Undo</button>` : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, action ? 9000 : 4000);
}

/* ---------- screens ---------- */
function render() {
  const count = Object.keys(db.people).length;
  if (!count && tab === 'tree') tab = 'home';
  $('#title').textContent = db.title;
  $('#subtitle').textContent = count ? count + (count === 1 ? ' relative' : ' relatives') : 'Saved only on this phone';
  if (mine) $('#subtitle').innerHTML = 'Demo, not saved <button class="leave" data-act="leavedemo">Leave demo</button>';
  document.querySelectorAll('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  const main = $('main');
  if (tab === 'settings') main.innerHTML = settingsView();
  else if (tab === 'home' || !count) main.innerHTML = `<div class="view"><div class="home"><div class="art"><picture><source srcset="tree-art-night.webp" media="(prefers-color-scheme: dark)"><img class="tree-art" src="tree-art.webp" alt="" width="1080" height="1066"></picture></div>
    <h2>${count ? 'Every branch has a story' : 'Start your tree'}</h2><p>${mine ? 'Explore a made-up family.' : count ? 'Wander through yours.' : 'Add yourself first, then your family.'}</p>
    <div class="stack">${count
      ? `<button class="btn primary" data-tab="tree">Open the family tree</button>${mine ? '<button class="btn" data-act="leavedemo">Leave the demo</button>' : '<button class="btn" data-tab="people">Find a relative</button>'}`
      : '<button class="btn primary" data-act="first">Build your tree</button><button class="btn" data-act="sample">Demo family tree</button>'}</div><p class="muted updated">Last updated ${esc(UPDATED)}</p></div></div>`;
  else if (tab === 'people') { main.innerHTML = peopleView(); }
  else {
    main.innerHTML = `<div class="view tree"><svg id="canvas" role="group" aria-label="Family tree. The People tab lists everyone."><g id="world"></g></svg>
      ${branch && db.people[branch] ? `<div class="branchbar"><span>${esc(branchName())}</span><button class="leave" data-act="everyone">Show everyone</button></div>` : ''}
      ${mixedUp(db).length ? `<div class="checkbar ${branch ? 'low' : ''}"><button class="btn" data-act="checklinks">Some links look mixed up. Check them</button></div>` : ''}
      <div class="tools"><button class="btn" data-act="branches">Branches</button><button class="btn" data-act="fit">Fit</button>${db.people[db.me] ? '<button class="btn" data-act="findme">Find me</button>' : ''}</div></div>`;
    drawTree();
    if (!view) fit(); else applyView();
    bindCanvas($('#canvas'));
  }
}

const GROUPS = [['', 'By name'], ['livesIn', 'Lives in'], ['bornIn', 'Born in'], ['diedIn', 'Died in']];
function peopleView() {
  return `<div class="view"><div class="stack">
    <input type="search" id="search" placeholder="Search names or cities" value="${esc(search)}" aria-label="Search names or cities">
    <div class="pair">${GROUPS.map(([k, label]) => `<button class="btn ${groupBy === k ? 'primary' : ''}" data-act="group" data-id="${k}" aria-pressed="${groupBy === k}">${label}</button>`).join('')}</div>
    <ul class="list" id="results">${results()}</ul></div></div>`;
}
/* the year that goes with each place, and the place with its name at that time */
const WHEN = { bornIn: 'birth', diedIn: 'death' };
const spoken = (place, date) => { const then = placeThen(place, yearOf(date)); return then && then.text !== place ? `${place} (then: ${then.text})` : place; };
const allNames = p => ['bornIn', 'diedIn'].flatMap(k => [p[k], (placeThen(p[k], yearOf(p[WHEN[k]])) || {}).text || '', placeNow(p[k])]);
function results() {
  const q = plain(search);
  const hit = text => !!q && plain(text).includes(q);
  let list = Object.values(db.people).filter(p => plain([fullName(p), p.bornAs, p.livesIn, p.birth, p.death, ...allNames(p)].join(' | ')).includes(q));
  // the "Died in" list is only for people who have passed away
  if (groupBy === 'diedIn') list = list.filter(p => p.passed || p.death || p.diedIn);
  const key = p => groupBy ? plain(p[groupBy]) || '\uffff' : '';
  list.sort((a, b) => key(a).localeCompare(key(b)) || fullName(a).localeCompare(fullName(b)));
  let last = null;
  return list.map(p => {
    let head = '';
    if (groupBy && key(p) !== last) { last = key(p); head = `<li><h3>${esc(p[groupBy] || 'Not added yet')}</h3></li>`; }
    // say which city matched, so it is clear why they are listed
    const shown = k => WHEN[k] ? spoken(p[k], p[WHEN[k]]) : p[k];
    const why = [...GROUPS.slice(1), ['birth', 'Born'], ['death', 'Died']].filter(([k]) => p[k] && (WHEN[k] || k === 'livesIn' || /[^\d\s]/.test(p[k])) && hit(shown(k) + ' | ' + (WHEN[k] ? placeNow(p[k]) : ''))).map(([k, label]) => `<span class="muted">${esc(label + ' ' + shown(k))}</span>`).join('');
    return head + `<li><button class="person" data-act="open" data-id="${p.id}">${face(p)}<span><b>${esc(fullName(p))}</b><span class="muted">${esc([years(p), relationLabel(db, db.me, p.id)].filter(Boolean).join(' · '))}</span>${why}</span></button></li>`;
  }).join('') || '<li class="muted">No one matches that.</li>';
}

const versionCard = () => `<div class="card"><h3>App version</h3><p>Last updated ${esc(UPDATED)}</p><button class="btn block" data-act="checkupdate">Check for updates</button></div>`;
function settingsView() {
  const size = pref('textSize') || '100';
  const textSize = `<div><label for="textSize">Text size</label><select id="textSize">${['100', '115', '130'].map(s => `<option value="${s}" ${s === size ? 'selected' : ''}>${s}%</option>`).join('')}</select></div>`;
  const sides = [...new Set([...(db.people[db.me] ? parentsOf(db, db.me) : []), ...(db.people[branch] ? [branch] : [])])];
  const sideName = id => `${nameOf(id)}’s ${parentsOf(db, db.me).includes(id) ? 'side' : 'branch'}`;
  const printCard = !Object.keys(db.people).length ? '' : `<div class="card"><h3>Print your tree</h3><p class="muted">Makes a picture you can print or save to Photos.</p>
    <div class="stack"><button class="btn primary" data-act="print">Everyone</button>${sides.map(id => `<button class="btn" data-act="print" data-id="${id}">${esc(sideName(id))}</button>`).join('')}</div></div>`;
  if (mine) return `<div class="view">${printCard}<div class="card"><h3>You are in the demo</h3><p>Nothing here is saved. Your own tree is untouched.</p><button class="btn primary block" data-act="leavedemo">Leave the demo</button></div><div class="card">${textSize}</div>${versionCard()}</div>`;
  const last = pref('lastBackup');
  return `<div class="view">${printCard}
    <div class="card"><h3>Back up</h3><p class="muted">${last ? 'Last backup made ' + esc(last) + '.' : 'No backup yet.'} A backup is the only other copy of your tree.</p>
      <div class="stack"><div><label for="pw">Password (optional)</label><input type="password" id="pw" autocomplete="new-password"></div>
      <p class="muted">If you forget this password, the backup cannot be opened.</p>
      <button class="btn primary" data-act="backup">Prepare backup</button><div id="backup-ready"></div></div></div>
    <div class="card"><h3>Restore</h3><p class="muted">Load a backup file. It replaces the tree on this phone.</p>
      <label class="btn block">Choose backup file<input type="file" id="restore" accept=".json,application/json"></label></div>
    <div class="card"><h3>Your tree</h3><div class="stack">
      <div><label for="treeName">Tree name</label><input type="text" id="treeName" maxlength="80" value="${esc(db.title)}"></div>
      ${textSize}
      <button class="btn danger" data-act="erase">Erase everything</button></div></div>
    <div class="card"><h3>Demo</h3><p class="muted">Look around a made-up family. Your own tree is not changed.</p><button class="btn block" data-act="sample">Demo family tree</button></div>
    <div class="card"><h3>Privacy</h3><p>Your family’s details are stored on this phone. The app has no accounts, ads or tracking, and sends nothing anywhere.</p></div>
    ${versionCard()}
  </div>`;
}

/* ---------- tree drawing ---------- */
let bounds = { x: 0, y: 0, w: 1, h: 1 }, places = new Map();
/* A storybook vine along one curve: a woody stem, a thin strand twining round it, leaves and a curling tendril. */
function vine(c, pts, curl) {
  const mix = (s, i) => { const r = 1 - s; return r * r * r * pts[0][i] + 3 * r * r * s * pts[1][i] + 3 * r * s * s * pts[2][i] + s * s * s * pts[3][i]; };
  const fine = Array.from({ length: 33 }, (_, n) => [mix(n / 32, 0), mix(n / 32, 1)]);
  let len = 0;
  const run = fine.map((p, n) => (len += n ? Math.hypot(p[0] - fine[n - 1][0], p[1] - fine[n - 1][1]) : 0));
  const at = d => {
    let n = 1;
    while (n < 32 && run[n] < d) n++;
    const a = fine[n - 1], b = fine[n], t = Math.max(0, Math.min(1, (d - run[n - 1]) / (run[n] - run[n - 1] || 1)));
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return { x: a[0] + dx * t, y: a[1] + dy * t, nx: -dy / l, ny: dx / l, turn: Math.atan2(dy, dx) * 180 / Math.PI };
  };
  const f = v => Math.round(v * 10) / 10;
  const stem = `M${pts[0]}C${pts[1]} ${pts[2]} ${pts[3]}`;
  let twine = '';
  for (let d = 0; d <= len; d += 3) {
    const q = at(d), o = Math.sin(d / 9) * 4.2 * Math.min(1, d / 14, (len - d) / 14);
    twine += `${d ? 'L' : 'M'}${f(q.x + q.nx * o)} ${f(q.y + q.ny * o)}`;
  }
  let out = `<path class="ln" style="stroke:${c}" d="${stem}"/><path class="twine" style="stroke:${c}" d="${twine}"/>`;
  for (let d = curl ? 30 : 16, side = 1; d < len - (curl ? 10 : 26); d += 31, side = -side) {
    const q = at(d), size = side > 0 ? 1 : .78;
    out += `<g transform="translate(${f(q.x)} ${f(q.y)}) rotate(${f(q.turn + side * 50)}) scale(${size})"><path class="leaf" style="fill:${c}" d="M0 0C2-3 4-6 9-6C13-6 15-2 18 0C14 1 13 5 8 5C4 5 2 2 0 0Z"/><path class="rib" d="M2 0Q9-1 15 0"/></g>`;
  }
  if (curl && len > 45) {
    const q = at(len * .6);
    out += `<g transform="translate(${f(q.x)} ${f(q.y)}) rotate(${f(q.turn - 115 * curl)}) scale(1 ${curl})"><path class="twine" style="stroke:${c}" d="M0 0C7 0 14-2 15-8C16-13 9-15 8-10C7-7 11-6 12-8"/></g>`;
  }
  return out;
}
/* A way down for a line that has to get past a row: the closest x that falls between or beside the cards. */
function clearX(nodes, want, from, to) {
  const crossed = nodes.filter(n => n.y < to && n.y + NODE_H > from);
  const free = x => crossed.every(n => x <= n.x - 5 || x >= n.x + NODE_W + 5);
  return [want, ...crossed.flatMap(n => [n.x - 6, n.x + NODE_W + 6])].filter(free).sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0];
}
/* straight runs with rounded corners */
function bent(points) {
  const pts = points.filter((p, i) => !i || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  const near = (a, b) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]), k = Math.min(9, d / 2) / (d || 1); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; };
  let d = `M${pts[0]}`;
  for (let i = 1; i < pts.length - 1; i++) d += `L${near(pts[i], pts[i - 1])}Q${pts[i]} ${near(pts[i], pts[i + 1])}`;
  return d + `L${pts[pts.length - 1]}`;
}
function drawTree() {
  if (branch && !db.people[branch]) branch = null;
  const t = layoutTree(branch ? onlyPeople(db, branchOf(db, branch)) : db, collapsed);
  places = new Map(t.nodes.map(n => [n.id, n]));
  let lines = '', knots = '';
  const slot = {}, hung = {};
  for (const u of t.unions.slice().sort((a, b) => b.past - a.past)) {
    const c = `var(--b${u.color})`;
    const ps = u.partners.map(id => places.get(id)).sort((a, b) => a.x - b.x);
    const row = Math.max(...ps.map(p => p.y)), y = row + NODE_H, level = ps.every(p => p.y === row);
    const apart = ps.length === 2 && ps[1].x - ps[0].x > NODE_W + PAIR_GAP + 1;
    const n = (slot[row] = (slot[row] || 0) + (apart ? 1 : 0));
    const kx = ps.reduce((s, p) => s + p.x + NODE_W / 2, 0) / ps.length;
    // one parent with children from different families: hang each family's lantern a little lower
    const spot = row + ':' + Math.round(kx), below = u.children.length ? (hung[spot] = (hung[spot] || 0) + 1) - 1 : 0;
    // always stay in the space above the next row
    const ky = Math.min(y + ROW - NODE_H - 30, y + 26 + (apart ? 12 * ((n % 3) || 3) : 0) + 20 * below);
    if (ps.length === 2 || u.children.length || u.folded) {
      for (const p of ps) {
        const x = p.x + NODE_W / 2;
        if (p.y < row) {
          // a partner from a higher row goes round the cards in between
          const top = p.y + NODE_H, gx = clearX(t.nodes, x, top + 14, ky);
          lines += `<path class="ln ${u.past ? 'past' : ''}" style="stroke:${c}" d="${bent([[x, top], [x, top + 16], [gx, top + 16], [gx, ky], [kx, ky]])}"/>`;
          continue;
        }
        lines += u.past ? `<path class="ln past" style="stroke:${c}" d="M${x} ${y}C${x} ${ky} ${x} ${ky} ${kx} ${ky}"/>`
          : vine(c, [[x, y], [x, ky], [x, ky], [kx, ky]], 0);
      }
    }
    if (u.past && ps.length === 2 && level) {
      // separated: a line between their two cards
      const count = p => t.unions.filter(o => o.partners.includes(p)).length;
      const left = count(u.partners.find(id => places.get(id) === ps[0])) <= count(u.partners.find(id => places.get(id) === ps[1]));
      const gx = !apart ? kx : left ? ps[0].x + NODE_W + PAIR_GAP / 2 : ps[1].x - PAIR_GAP / 2;
      knots += `<path class="split" d="M${gx} ${row + 14}V${y + 6}"/>`;
    }
    for (const id of u.children) {
      const k = places.get(id), x = k.x + NODE_W / 2, dy = k.y - ky;
      if (dy <= 0) continue; // links that go in a circle: the "check links" note deals with these
      if (dy > ROW) {
        // a child more than one row down
        const gx = clearX(t.nodes, x, ky + 14, k.y - 14);
        lines += `<path class="ln" style="stroke:${c}" d="${bent([[kx, ky], [gx, ky], [gx, k.y - 24], [x, k.y - 24], [x, k.y]])}"/>`;
        continue;
      }
      lines += vine(c, [[kx, ky], [kx, ky + dy * .7], [x, ky + dy * .3], [x, k.y]], x < kx ? -1 : 1);
    }
    if (u.folded) {
      knots += `<g class="pill" data-knot="${u.id}" role="button" tabindex="0" aria-label="Show ${u.folded} more relatives"><path class="ln" style="stroke:${c};stroke-dasharray:1 8" d="M${kx} ${ky}v30"/><rect x="${kx - 26}" y="${ky + 30}" width="52" height="28" rx="14" style="stroke:${c}"/><text x="${kx}" y="${ky + 49}">+${u.folded}</text></g>`;
    }
    if (ps.length === 2 || u.children.length || u.folded) {
      const act = u.children.length || u.folded ? `data-knot="${u.id}" role="button" tabindex="0" aria-label="${u.folded ? 'Open' : 'Fold away'} this branch"` : '';
      knots += `<g ${act}><circle cx="${kx}" cy="${ky}" r="18" fill="transparent"/><circle class="glow" style="fill:${c}" cx="${kx}" cy="${ky}" r="15"/><g class="lantern ${u.past ? 'past' : ''}" style="stroke:${c}" transform="translate(${kx} ${ky})"><path d="M0-14v3M-3-9a3 3 0 0 1 6 0"/><path class="cap" style="fill:${c}" d="M-8-5L-4-9h8l4 4zM-5 10h10l2 3h-14z"/><path class="glass" d="M-6-5h12l-1.5 15h-9z"/><path class="flame" d="M0-2c3 3 2.5 6 0 7c-2.500-1-3-4 0-7z"/></g></g>`;
    }
  }
  let nodes = '';
  for (const n of t.nodes) {
    const p = db.people[n.id], me = db.me === p.id, cx = NODE_W / 2, c = ringColor(p.id);
    const name = p.given || p.family || 'Unnamed';
    const cut = (t, max) => esc(t.length > max ? t.slice(0, max - 1) + '…' : t);
    const last = p.given ? p.family : '';
    // first name, family name, maiden name, years: each takes a line only if it is filled in
    let y = 94;
    const words = [`<text class="nm" x="${cx}" y="${y}">${cut(name, 11)}</text>`];
    if (last) words.push(`<text class="ln2" x="${cx}" y="${y += 15}">${cut(last, 14)}</text>`);
    if (p.bornAs) words.push(`<text class="nee" x="${cx}" y="${y += 13}">${cut('née ' + p.bornAs, 17)}</text>`);
    words.push(`<text class="yr" x="${cx}" y="${y + 16}">${esc(years(p).slice(0, 18))}</text>`);
    const pic = p.photo
      ? `<image href="${p.photo}" x="${cx - 30}" y="10" width="60" height="60" preserveAspectRatio="xMidYMid slice" clip-path="url(#round)"/>`
      : `<svg x="${cx - 30}" y="10" width="60" height="60" viewBox="0 0 120 120"><use href="#av-${p.avatar}"/></svg>`;
    nodes += `<g class="node ${me ? 'me' : ''}" data-person="${p.id}" role="button" tabindex="0" aria-label="${esc([fullName(p), p.bornAs && 'née ' + p.bornAs, years(p)].filter(Boolean).join(' '))}" transform="translate(${n.x} ${n.y})">
      ${me ? `<rect class="halo" x="-6" y="-6" width="${NODE_W + 12}" height="${NODE_H + 12}" rx="28"/>` : ''}
      <path class="box" d="M0 ${NODE_W / 2}A${NODE_W / 2} ${NODE_W / 2} 0 0 1 ${NODE_W} ${NODE_W / 2}V${NODE_H - 8}Q${NODE_W} ${NODE_H} ${NODE_W - 8} ${NODE_H}H8Q0 ${NODE_H} 0 ${NODE_H - 8}Z"/>
      <circle cx="${cx}" cy="40" r="33" fill="none" style="stroke:${c};stroke-width:3"/>
      ${p.passed || p.death ? `<circle cx="${cx}" cy="40" r="37" fill="none" style="stroke:${c};stroke-width:1.2"/>` : ''}
      ${pic}
      ${words.join('')}
      ${me ? `<g class="youtag"><rect x="${cx - 22}" y="-14" width="44" height="22" rx="11"/><text x="${cx}" y="1">You</text></g>` : ''}
    </g>`;
  }
  $('#world').innerHTML = lines + knots + nodes;
  const xs = t.nodes.map(n => n.x), ys = t.nodes.map(n => n.y);
  bounds = { x: Math.min(...xs), y: Math.min(...ys) - 16 };
  bounds.w = Math.max(...xs) + NODE_W - bounds.x;
  bounds.h = Math.max(...ys) + NODE_H + 70 - bounds.y;
}

/* ---------- a picture of the whole tree, for printing or saving ---------- */
let picture = null;
const asData = async url => {
  const blob = await (await fetch(url)).blob();
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
};
function printableWorld() {
  const folded = [...collapsed], root = document.documentElement;
  // away from the tree screen, draw it out of sight
  let holder = null;
  if (!$('#world')) {
    document.body.insertAdjacentHTML('beforeend', '<svg id="offscreen" aria-hidden="true" width="10" height="10" style="position:fixed;left:-9999px;top:0"><g id="world"></g></svg>');
    holder = $('#offscreen');
  }
  collapsed.clear(); drawTree();
  root.classList.add('printing'); // parchment colours, even at night
  const world = $('#world'), copy = world.cloneNode(true), box = world.getBBox();
  const from = world.querySelectorAll('*'), to = copy.querySelectorAll('*');
  const props = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-dasharray', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor'];
  from.forEach((el, i) => { const cs = getComputedStyle(el); for (const k of props) to[i].style.setProperty(k, cs.getPropertyValue(k)); });
  root.classList.remove('printing');
  folded.forEach(id => collapsed.add(id));
  if (holder) holder.remove(); else { drawTree(); applyView(); }
  copy.removeAttribute('transform');
  return { copy, box };
}
async function makePicture(side) {
  toast('Drawing your tree…');
  const [fell, garamond, art] = await Promise.all(['im-fell-english-latin-400-normal.woff2', 'eb-garamond-latin-400-normal.woff2', 'tree-art.webp'].map(asData));
  const was = branch;
  branch = side || null;
  const { copy, box } = printableWorld();
  const label = branch ? branchName() : '';
  branch = was;
  const xml = new XMLSerializer();
  const pad = 70, w = Math.max(box.width + pad * 2, 640), z = Math.max(1, w / 1300), head = 160 * z, h = box.height + head + pad * z;
  const k = Math.min(4, Math.sqrt(14e6 / (w * h)), 5000 / Math.max(w, h));
  const sprite = [...document.querySelector('svg.sprite').children].map(el => xml.serializeToString(el)).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * k)}" height="${Math.round(h * k)}" viewBox="0 0 ${w} ${h}">
    <style>@font-face{font-family:Fell;src:url(${fell})}@font-face{font-family:Garamond;src:url(${garamond})}</style>${sprite}
    <rect width="${w}" height="${h}" fill="#F3EAD2"/>
    <rect x="18" y="18" width="${w - 36}" height="${h - 36}" fill="none" stroke="#7A6643" stroke-width="2.5"/>
    <rect x="26" y="26" width="${w - 52}" height="${h - 52}" fill="none" stroke="#7A6643" stroke-width="1"/>
    <image href="${art}" x="${38 * z}" y="${38 * z}" width="${62 * z}" height="${61 * z}" style="mix-blend-mode:multiply"/>
    <text x="${w / 2}" y="${104 * z}" text-anchor="middle" style="font:${Math.round(Math.min(46 * z, (w - 340) / (Math.max(db.title.length, 1) * .48)))}px Fell,Georgia,serif" fill="#2A2015">${esc(db.title)}</text>
    <text x="${w - 44}" y="${h - 40}" text-anchor="end" style="font:${17 * z}px Fell,Georgia,serif" fill="#5B4B33">Made by rootstobranches</text>
    ${label ? `<text x="${w / 2}" y="${138 * z}" text-anchor="middle" style="font:${22 * z}px Fell,Georgia,serif" fill="#5B4B33">${esc(label)}</text>` : ''}
    <g transform="translate(${(w - box.width) / 2 - box.x} ${head - box.y})">${[...copy.children].map(el => xml.serializeToString(el)).join('')}</g></svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const img = new Image();
  img.src = url;
  await img.decode();
  await new Promise(res => setTimeout(res, 300)); // lets Safari finish loading the fonts inside the picture
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
  canvas.getContext('2d').drawImage(img, 0, 0);
  URL.revokeObjectURL(url);
  const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', .92));
  if (!blob) throw new Error('too large');
  picture = new File([blob], 'family-tree.jpg', { type: 'image/jpeg' });
  $('#toast').hidden = true;
  sheet(`<div class="stack"><h2>Your tree, ready to print</h2><img class="poster" src="${URL.createObjectURL(blob)}" alt="Picture of the whole family tree">
    <button class="btn primary" data-act="sharepicture">Print or save</button>
    <p class="muted">Choose Print in the menu that opens. The picture shows names, faces and years.</p></div>`, 'Print your tree');
}
async function shareFile(file) {
  if (!file) return;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
}

const applyView = () => $('#world') && $('#world').setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
function fit() {
  const el = $('#canvas');
  if (!el) return;
  const top = (branch ? 46 : 0) + ($('.checkbar') ? 52 : 0), W = el.clientWidth, H = el.clientHeight - 60 - top;
  const k = Math.max(.05, Math.min(1.1, (W - 24) / bounds.w, (H - 16) / bounds.h));
  view = { k, x: (W - bounds.w * k) / 2 - bounds.x * k, y: top + (H - bounds.h * k) / 2 - bounds.y * k };
  applyView();
}
function centreOn(id) {
  const el = $('#canvas'), n = places.get(id);
  if (!el) return;
  if (!n) {
    if (branch) { branch = null; view = null; render(); } else { collapsed.clear(); drawTree(); }
    if (places.has(id)) centreOn(id);
    return;
  }
  view = { k: 1, x: el.clientWidth / 2 - (n.x + NODE_W / 2), y: el.clientHeight / 2 - (n.y + NODE_H / 2) };
  applyView();
}
function toggleBranch(id) {
  collapsed.has(id) ? collapsed.delete(id) : collapsed.add(id);
  drawTree();
}
function activate(target) {
  const person = target.closest('[data-person]'), knot = target.closest('[data-knot]');
  if (person) openProfile(person.dataset.person);
  else if (knot) toggleBranch(knot.dataset.knot);
}
function zoomAt(px, py, factor) {
  const k = Math.max(.05, Math.min(2.5, view.k * factor)), f = k / view.k;
  view = { k, x: px - (px - view.x) * f, y: py - (py - view.y) * f };
  applyView();
}
function bindCanvas(el) {
  const fingers = new Map();
  let moved = 0, start = null;
  const local = e => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  el.addEventListener('pointerdown', e => {
    if (!fingers.size) { moved = 0; start = e.target; }
    fingers.set(e.pointerId, local(e));
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* not capturable */ }
  });
  el.addEventListener('pointermove', e => {
    if (!fingers.has(e.pointerId)) return;
    const before = [...fingers.values()], old = fingers.get(e.pointerId), now = local(e);
    fingers.set(e.pointerId, now);
    const after = [...fingers.values()];
    moved += Math.hypot(now[0] - old[0], now[1] - old[1]);
    if (after.length === 1) { view.x += now[0] - old[0]; view.y += now[1] - old[1]; applyView(); }
    else {
      const d = a => Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) || 1;
      const m = a => [(a[0][0] + a[1][0]) / 2, (a[0][1] + a[1][1]) / 2];
      view.x += m(after)[0] - m(before)[0]; view.y += m(after)[1] - m(before)[1];
      zoomAt(m(after)[0], m(after)[1], d(after) / d(before));
      moved += 20;
    }
  });
  const end = e => {
    if (!fingers.delete(e.pointerId)) return;
    if (!fingers.size && moved < 10 && e.type === 'pointerup') { const t = start; setTimeout(() => activate(t), 0); }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('wheel', e => { e.preventDefault(); const [x, y] = local(e); zoomAt(x, y, e.deltaY < 0 ? 1.1 : .9); }, { passive: false });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(e.target); } });
}

/* ---------- sheets ---------- */
let editing = null;
function sheet(html, label) {
  $('#layer').innerHTML = `<div class="scrim"><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1">
    <div class="sheet-head"><button class="close" data-act="close">Close</button></div>${html}</div></div>`;
  $('.sheet').focus();
}
const closeSheet = () => { $('#layer').innerHTML = ''; editing = null; };
function ask(title, text, yes, then) {
  sheet(`<div class="stack"><h2>${esc(title)}</h2><p>${esc(text)}</p><button class="btn danger" id="yes">${esc(yes)}</button><button class="btn" data-act="close">Cancel</button></div>`, title);
  $('#yes').onclick = () => { closeSheet(); then(); };
}

function openProfile(id) {
  const p = db.people[id];
  if (!p) return;
  const rel = relationLabel(db, db.me, id);
  const u = parentUnion(db, id);
  const kin = [
    ...parentsOf(db, id).map(x => [x, 'Parent']),
    ...stepParentsOf(db, id).map(x => [x, parentsOf(db, id).some(p => partnersOf(db, p).includes(x) && !pastPartners(db, p, x)) ? 'Parent’s partner' : 'Parent’s former partner']),
    ...partnersOf(db, id).map(x => [x, pastPartners(db, id, x) ? 'Separated' : 'Partner']),
    ...[...siblingsOf(db, id), ...halfSiblingsOf(db, id)].map(x => [x, 'Sibling']), ...stepSiblingsOf(db, id).map(x => [x, 'Family']),
    ...childrenOf(db, id).map(x => [x, 'Child']), ...stepChildrenOf(db, id).map(x => [x, 'Partner’s child'])];
  const row = (label, value, href) => value ? `<div class="row"><span>${label}</span><span>${href ? `<a href="${esc(href)}">${esc(value)}</a>` : esc(value)}</span></div>` : '';
  sheet(`<div class="hero" style="--hero:${u ? `var(--t${u.color})` : 'var(--surface-300)'}">${face(p, 'big')}</div>
    <div class="names"><h2>${esc(fullName(p))}</h2>${p.bornAs ? `<em>née ${esc(p.bornAs)}</em>` : ''}<div class="muted">${esc(years(p))}</div>${rel ? `<span class="chip">${esc(rel)}</span>` : ''}</div>
    ${p.story ? `<h3>Story</h3><p class="story">${esc(p.story)}</p>` : ''}
    <div class="rows">${row('Born', p.birth)}${row('Born in', spoken(p.bornIn, p.birth))}${row('Died', p.death)}${row('Died in', spoken(p.diedIn, p.death))}${row('Lives in', p.livesIn)}${row('Phone', p.phone, p.phone && 'tel:' + p.phone.replace(/[^\d+]/g, ''))}${row('Email', p.email, p.email && 'mailto:' + encodeURIComponent(p.email).replace('%40', '@'))}${row('Source', p.source)}</div>
    ${kin.length ? `<h3>Family</h3><div class="kin">${kin.map(([x, label]) => `<button data-act="open" data-id="${x}">${face(db.people[x])}<b>${esc(db.people[x].given || db.people[x].family)}</b><br>${label}</button>`).join('')}</div>` : ''}
    <div class="stack">${Object.keys(db.people).length > 1 ? `<button class="btn" data-act="links" data-id="${id}">Change or remove links</button>` : ''}<div class="pair"><button class="btn primary" data-act="relative" data-id="${id}">Add a relative</button><button class="btn" data-act="edit" data-id="${id}">Edit</button></div>
    <button class="btn" data-act="branch" data-id="${id}">Show only their branch</button>
    ${db.me !== id ? `<button class="btn" data-act="thisisme" data-id="${id}">This is me</button>` : ''}
    <p class="muted" style="text-align:center">Saved only on this phone.</p></div>`, fullName(p));
}

/* ---------- questions after linking ---------- */
function question(title, note, choices) {
  sheet(`<div class="stack"><h2>${esc(title)}</h2>${note ? `<p class="muted">${esc(note)}</p>` : ''}${choices.map((c, i) => `<button class="btn" id="choice${i}">${esc(c[0])}</button>`).join('')}</div>`, title);
  choices.forEach((c, i) => { $('#choice' + i).onclick = async () => { closeSheet(); if (c[1]) { c[1](); view = null; await save(); render(); } if (c[2]) c[2](); }; });
}
/* A new partner: are they also the parent of children already there? */
function askShared(parent, partner, next) {
  const solo = db.unions.find(u => u.partners.length === 1 && u.partners[0] === parent && u.children.length);
  if (!solo) return next ? next() : false;
  const kids = solo.children.slice();
  question(`Is ${nameOf(partner)} also a parent of ${andList(kids)}?`, 'This keeps brothers and sisters together.', [
    [kids.length > 1 ? 'Yes, of all of them' : 'Yes', () => kids.forEach(k => setParents(db, k, [parent, partner])), next],
    ['No', null, next]]);
  return true;
}
/* A first parent: is their partner the other one? */
function askSecond(child) {
  const u = parentUnion(db, child);
  if (!u || u.partners.length !== 1) return false;
  const first = u.partners[0], others = partnersOf(db, first).filter(q => q !== child && !wouldLoop(db, q, child));
  if (!others.length) return false;
  question(`Who is ${nameOf(child)}’s other parent?`, '', [...others.map(q => [nameOf(q), () => setParents(db, child, [first, q])]), ['Someone else, or not sure', null]]);
  return true;
}
function followUp(kind, id, other) {
  if (kind === 'partner') return askShared(id, other, () => askShared(other, id));
  return kind === 'parent' ? askSecond(id) : false;
}

/* ---------- choosing parents outright ---------- */
function openParents(id) {
  const now = parentsOf(db, id);
  const choices = Object.keys(db.people).filter(x => x !== id && !wouldLoop(db, x, id)).sort((a, b) => fullName(db.people[a]).localeCompare(fullName(db.people[b])));
  const select = (n, label) => `<div><label for="parent${n}">${label}</label><select id="parent${n}"><option value="">Not in the tree</option>${choices.map(x => `<option value="${x}" ${now[n] === x ? 'selected' : ''}>${esc(fullName(db.people[x]))}</option>`).join('')}</select></div>`;
  sheet(`<div class="stack"><h2>${esc(nameOf(id))}’s parents</h2><p class="muted">People with the same two parents show as brothers and sisters.</p>
    ${select(0, 'First parent')}${select(1, 'Second parent')}<button class="btn primary" id="saveParents">Save parents</button></div>`, 'Choose parents');
  $('#saveParents').onclick = async () => {
    const picked = [...new Set([$('#parent0').value, $('#parent1').value].filter(Boolean))];
    const before = JSON.stringify(db), had = mixedUp(db).length;
    setParents(db, id, picked);
    closeSheet();
    if (mixedUp(db).length > had) { db = JSON.parse(before); render(); return toast('Not changed: those people are already related in a way that rules this out.'); }
    undo = before; view = null; await save(); render(); toast('Parents saved.', 'undo');
  };
}

/* ---------- links between people ---------- */
const linksOf = id => [
  ...parentsOf(db, id).map(x => [x, 'Parent']),
  ...partnersOf(db, id).map(x => [x, pastPartners(db, id, x) ? 'Separated' : 'Partner']),
  ...[...siblingsOf(db, id), ...halfSiblingsOf(db, id)].map(x => [x, 'Sibling']),
  ...childrenOf(db, id).map(x => [x, 'Child'])];
const unionOfPair = (a, b) => db.unions.find(u => u.partners.includes(a) && u.partners.includes(b));
const andList = ids => ids.map(nameOf).join(', ').replace(/, ([^,]*)$/, ' and $1');

function openCheck() {
  const said = { loop: 'one is listed as the other’s parent or grandparent in a circle.', line: 'they are partners, and one is also the other’s parent or grandparent.', siblings: 'they are partners, and also brother and sister.' };
  sheet(`<div class="stack"><h2>Check these links</h2><p class="muted">Open the person and remove the link that is wrong. Nobody gets deleted.</p>
    ${mixedUp(db).map(m => `<p><b>${esc(nameOf(m.a))} and ${esc(nameOf(m.b))}</b>: ${said[m.why]}</p><button class="btn" data-act="links" data-id="${m.a}">Fix ${esc(nameOf(m.a))}’s links</button>`).join('')}</div>`, 'Check links');
}
function openLinks(id) {
  sheet(`<div class="stack"><h2>${esc(nameOf(id))}’s links</h2><p class="muted">Removing a link keeps both people in your tree.</p><button class="btn primary" data-act="parents" data-id="${id}">Choose ${esc(nameOf(id))}’s parents</button>
    ${linksOf(id).map(([x, role]) => {
      const partner = role === 'Partner' || role === 'Separated';
      return `<div class="linkrow">${face(db.people[x])}<div><b>${esc(fullName(db.people[x]))}</b><br><span class="muted">${role}</span></div>
        <div class="linkacts">${partner ? `<button class="btn" data-act="past" data-id="${id}" data-other="${x}">${role === 'Partner' ? 'Mark as separated' : 'Mark as together'}</button>` : ''}
        <button class="btn" data-act="unlink" data-id="${id}" data-other="${x}" data-role="${partner ? 'partner' : role.toLowerCase()}" aria-label="Remove link to ${esc(fullName(db.people[x]))}">Remove</button></div></div>`;
    }).join('')}</div>`, 'Links');
}

function unlink(id, other, role) {
  const a = nameOf(id), b = nameOf(other);
  const change = fn => async () => {
    closeSheet(); undo = JSON.stringify(db); fn(); view = null;
    await save(); render(); toast('Link removed.', 'undo');
  };
  if (role === 'partner') {
    const u = unionOfPair(id, other);
    if (!u.children.length) return ask(`Unlink ${a} and ${b}?`, 'They will no longer be shown as partners. Both stay in your tree.', 'Unlink', change(() => unlinkPartners(db, u.id, id)));
    sheet(`<div class="stack"><h2>${esc(`Unlink ${a} and ${b}?`)}</h2>
      <p>They share ${esc(andList(u.children))}. Who should stay linked as the parent?</p>
      <button class="btn" id="keepA">${esc(a)}</button><button class="btn" id="keepB">${esc(b)}</button>
      <p class="muted">Were they together once? Choose “Mark as separated” instead, and both stay parents.</p>
      <button class="btn" data-act="close">Cancel</button></div>`, 'Unlink partners');
    $('#keepA').onclick = change(() => unlinkPartners(db, u.id, id));
    $('#keepB').onclick = change(() => unlinkPartners(db, u.id, other));
    return;
  }
  if (role === 'sibling') {
    const shared = parentsOf(db, id).filter(p => parentsOf(db, other).includes(p)), rest = parentsOf(db, other).filter(p => !shared.includes(p));
    return ask(`Unlink ${b}?`, `${b} will no longer be shown as a child of ${andList(shared)}.${rest.length ? ` ${andList(rest)} stays as a parent.` : ''} Everyone stays in your tree.`,
      'Unlink', change(() => shared.forEach(p => unlinkChild(db, other, p))));
  }
  const child = role === 'child' ? other : id, parent = role === 'child' ? id : other;
  const rest = parentsOf(db, child).filter(p => p !== parent);
  ask(`Unlink ${a} and ${b}?`, `${nameOf(child)} will no longer be shown as ${nameOf(parent)}’s child.${rest.length ? ` ${andList(rest)} stays as a parent.` : ''} Everyone stays in your tree.`,
    'Unlink', change(() => unlinkChild(db, child, parent)));
}

function openForm(person, link) {
  const isNew = !db.people[person.id];
  editing = { p: Object.assign({}, person), link };
  const field = (k, label, type = 'text', extra = '') => `<div><label for="f-${k}">${label}</label><input type="${type}" id="f-${k}" data-f="${k}" maxlength="${FIELDS[k]}" value="${esc(person[k])}" ${extra}></div>`;
  sheet(`<form class="stack" id="form" novalidate><h2>${isNew ? 'Add a person' : 'Edit ' + esc(person.given || 'person')}</h2>
    ${link ? `<p class="muted">${esc(link.label)}</p>` : ''}
    <div style="text-align:center" id="preview">${face(editing.p, 'big')}</div>
    <div class="pair"><label class="btn">Add a photo<input type="file" id="photo" accept="image/*"></label><button type="button" class="btn" data-act="nophoto">Remove photo</button></div>
    <details><summary class="btn block">Or pick a drawing</summary><div class="avatars">${AVATARS.map(a => `<button type="button" data-act="avatar" data-id="${a}" aria-label="${AVATAR_NAMES[a]}" aria-pressed="${a === person.avatar}">${a === 'placeholder' ? '<span class="none">No drawing</span>' : `<svg viewBox="0 0 120 120"><use href="#av-${a}"/></svg>`}</button>`).join('')}</div></details>
    ${field('given', 'First name')}${field('family', 'Last name')}${field('bornAs', 'Maiden name (or name at birth)')}
    ${field('birth', 'Born', 'text', 'placeholder="1946 or 12 May 1946"')}
    ${field('bornIn', 'City born', 'text', 'placeholder="City, country"')}<div class="then" id="then-bornIn"></div>
    <label class="check"><input type="checkbox" id="f-passed" ${person.passed || person.death || person.diedIn ? 'checked' : ''}> Has passed away</label>
    ${field('death', 'Died')}${field('diedIn', 'City died', 'text', 'placeholder="City, country"')}<div class="then" id="then-diedIn"></div>${field('livesIn', 'Lives in', 'text', 'placeholder="Town or city"')}${field('phone', 'Phone', 'tel')}${field('email', 'Email', 'email', 'autocapitalize="off"')}
    <div><label for="f-story">Story and notes</label><textarea id="f-story" data-f="story" maxlength="${FIELDS.story}">${esc(person.story)}</textarea></div>
    ${field('source', 'How do you know this?', 'text', 'placeholder="Told by Grandma, birth certificate"')}
    ${isNew ? '' : `<div class="far"><button class="btn danger block" type="button" data-act="delete" data-id="${person.id}">Delete this person</button></div>`}</form>`, isNew ? 'Add a person' : 'Edit person');
  // Save stays at the top of the card while you scroll, a long way from Delete
  const head = $('.sheet-head');
  head.classList.add('editing');
  head.querySelector('.close').textContent = 'Cancel';
  head.insertAdjacentHTML('beforeend', '<button class="btn primary" type="submit" form="form">Save</button>');
  $('#form').onsubmit = e => { e.preventDefault(); submitForm(); };
  Object.keys(WHEN).forEach(showThen);
}

/* under a city box: what the place was called in that year, with a button to use it */
function showThen(k) {
  const box = $('#then-' + k), year = yearOf($('#f-' + WHEN[k]).value), typed = $('#f-' + k).value.trim();
  const then = placeThen(typed, year);
  box.innerHTML = !then ? '' : then.text === typed.split(',').map(x => x.trim()).filter(Boolean).join(', ') ? `<p class="muted">${esc(then.note)}</p>`
    : `<p class="muted">In ${year} this was “${esc(then.text)}”. ${esc(then.note)}</p><button type="button" class="btn" data-act="usethen" data-id="${k}" data-name="${esc(then.text)}">Use that name</button>`;
}

async function submitForm() {
  const { p, link } = editing;
  document.querySelectorAll('[data-f]').forEach(el => { p[el.dataset.f] = el.value.trim(); });
  p.passed = $('#f-passed').checked || !!p.death || !!p.diedIn;
  if (!p.given && !p.family) { toast('Add a first or last name.'); $('#f-given').focus(); return; }
  const isNew = !db.people[p.id];
  db.people[p.id] = p;
  if (link) link.apply(p.id);
  if (isNew && !db.me && !link) db.me = p.id;
  closeSheet();
  if (isNew) { view = null; collapsed.clear(); showIfHidden(p.id); if (tab === 'home') tab = 'tree'; }
  await save();
  render();
  if (!isNew) openProfile(p.id);
  else if (link && link.after) link.after(p.id);
}

/* ---------- one side of the family at a time ---------- */
const branchName = () => db.people[branch] ? `${nameOf(branch)}’s ${parentsOf(db, db.me).includes(branch) ? 'side' : 'branch'}` : '';
const showIfHidden = id => { if (branch && !branchOf(db, branch).has(id)) branch = null; };
function openBranches() {
  const me = db.people[db.me], parents = me ? parentsOf(db, db.me) : [];
  const pick = (id, label) => `<button class="btn ${branch === id ? 'primary' : ''}" data-act="branch" data-id="${id}">${esc(label)}</button>`;
  sheet(`<div class="stack"><h2>Which part of the tree?</h2>
    <button class="btn ${branch ? '' : 'primary'}" data-act="everyone">Everyone</button>
    ${parents.map(p => pick(p, nameOf(p) + '’s side')).join('')}
    ${parents.length < 2 ? `<p class="muted">${me ? 'Add your parents to see each side on its own.' : 'Open your own card and choose “This is me” to see your two sides.'}</p>` : ''}
    <p class="muted">For anyone else, tap their card and choose “Show only their branch”.</p></div>`, 'Branches');
}

/* ---------- relationships ---------- */
const nextColor = () => [0, 1, 2, 3, 4].map(c => [db.unions.filter(u => u.color === c).length, c]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0][1];
const addUnion = (partners, children = []) => { const u = { id: uid('u'), partners, children, color: nextColor() }; db.unions.push(u); return u; };
const nameOf = id => db.people[id].given || db.people[id].family;

function openRelative(id) {
  const u = parentUnion(db, id);
  const parents = parentsOf(db, id);
  const options = [['parent', 'A parent', !u || u.partners.length < 2], ['partner', 'A partner', true], ['child', 'A child', true], ['sibling', 'A brother or sister', !!u],
    ['parentpartner', 'A parent’s partner', !!parents.length]];
  sheet(`<div class="stack"><h2>Who are you adding for ${esc(nameOf(id))}?</h2>
    ${options.filter(o => o[2]).map(o => `<button class="btn" data-act="kind" data-id="${id}" data-kind="${o[0]}">${o[1]}</button>`).join('')}
    ${u ? '' : '<p class="muted">To add a brother, sister or parent’s partner, add a parent first.</p>'}</div>`, 'Add a relative');
}

function canLink(kind, id, other) {
  if (id === other) return false;
  // already directly related: a second kind of link would contradict the first
  if ([...partnersOf(db, id), ...parentsOf(db, id), ...childrenOf(db, id), ...siblingsOf(db, id), ...halfSiblingsOf(db, id)].includes(other)) return false;
  const u = parentUnion(db, id);
  if (kind === 'parent') return !parentsOf(db, id).includes(other) && !wouldLoop(db, other, id);
  if (kind === 'partner') return !partnersOf(db, id).includes(other) && !ancestors(db, id).has(other) && !ancestors(db, other).has(id);
  if (kind === 'child') return !parentUnion(db, other) && !wouldLoop(db, id, other);
  if (kind === 'parentpartner') return !parentsOf(db, id).includes(other) && !stepParentsOf(db, id).includes(other) && !ancestors(db, id).has(other) && !ancestors(db, other).has(id);
  return !parentUnion(db, other) && !!u && ![...u.partners, ...stepParentsOf(db, id)].some(p => wouldLoop(db, p, other));
}

function openKind(kind, id) {
  const others = Object.values(db.people).filter(p => canLink(kind, id, p.id)).sort((a, b) => fullName(a).localeCompare(fullName(b)));
  const mine = unionsOf(db, id);
  let extra = '';
  if (kind === 'child' && mine.some(u => u.partners.length === 2)) extra = `<div><label for="which">The other parent</label><select id="which">${mine.filter(u => u.partners.length === 2).map(u => `<option value="${u.id}">${esc(nameOf(u.partners.find(x => x !== id)))}</option>`).join('')}<option value="">Not in the tree</option></select></div>`;
  // blended families: ask who the new person is connected through
  if (kind === 'parentpartner') extra = `<div><label for="via">Partner of</label><select id="via">${parentsOf(db, id).map(x => `<option value="${x}">${esc(nameOf(x))}</option>`).join('')}</select></div>`;
  if (kind === 'sibling') {
    const pair = parentsOf(db, id), name = x => nameOf(x);
    const choices = [['same', pair.map(name).join(' and ')],
      ...pair.map(x => [x, pair.length === 2 ? `${name(x)}, not ${name(pair.find(y => y !== x))}` : `${name(x)}, with a different other parent`]),
      ...stepParentsOf(db, id).map(x => [x, `${name(x)}, not ${pair.map(name).join(' or ')}`])];
    extra = `<div><label for="via">Whose child are they?</label><select id="via">${choices.map(c => `<option value="${c[0]}">${esc(c[1])}</option>`).join('')}</select></div>`;
  }
  const word = WORDS[kind].toLowerCase();
  sheet(`<div class="stack"><h2>Add a ${word}</h2>${extra}
    <button class="btn primary" data-act="newlink" data-id="${id}" data-kind="${kind}">Someone new</button>
    ${others.length ? `<div><label for="existing">Or someone already in the tree</label><select id="existing"><option value="">Choose a person…</option>${others.map(p => `<option value="${p.id}">${esc(fullName(p))}</option>`).join('')}</select></div>
    <button class="btn" data-act="oldlink" data-id="${id}" data-kind="${kind}">Connect them</button>` : ''}</div>`, 'Add a ' + word);
}

const WORDS = { parent: 'Parent', partner: 'Partner', child: 'Child', sibling: 'Brother or sister', parentpartner: 'Parent’s partner' };
function linker(kind, id) {
  const via = $('#via') && $('#via').value;
  const which = $('#which') ? $('#which').value : null;
  return other => {
    const u = parentUnion(db, id);
    if (kind === 'parentpartner') { if (!partnersOf(db, via).includes(other)) addUnion([via, other]); }
    else if (kind === 'sibling' && via && via !== 'same') {
      // that person's children from elsewhere get their own family
      (unionsOf(db, via).find(x => x.partners.length === 1 && x !== u) || addUnion([via])).children.push(other);
    }
    else if (kind === 'parent') {
      // join the children that parent already has, so they show as brothers and sisters
      const solo = unionsOf(db, other).find(x => x.partners.length === 1);
      if (u) u.partners.push(other); else if (solo) solo.children.push(id); else addUnion([other], [id]);
    }
    else if (kind === 'sibling') u.children.push(other);
    else if (kind === 'partner') {
      const solo = unionsOf(db, id).find(x => x.partners.length === 1);
      if (solo && !solo.children.length) solo.partners.push(other); else addUnion([id, other]);
    } else {
      let target = which ? db.unions.find(x => x.id === which) : null;
      if (!target && which !== '') target = unionsOf(db, id)[0];
      if (!target) target = unionsOf(db, id).find(x => x.partners.length === 1) || addUnion([id]);
      target.children.push(other);
    }
  };
}

function removePerson(id) {
  undo = JSON.stringify(db);
  delete db.people[id];
  for (const u of db.unions) {
    u.partners = u.partners.filter(x => x !== id);
    u.children = u.children.filter(x => x !== id);
  }
  db.unions = db.unions.filter(u => u.partners.length && (u.partners.length === 2 || u.children.length));
  if (db.me === id) db.me = null;
  view = null;
  save(); render(); toast('Person deleted.', 'undo');
}

/* ---------- photos: resized and re-encoded, which drops location data ---------- */
async function readPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight), out = Math.min(600, side);
    const c = document.createElement('canvas');
    c.width = c.height = out;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, out, out);
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
    return c.toDataURL('image/jpeg', .82);
  } finally { URL.revokeObjectURL(url); }
}

/* ---------- backup and restore ---------- */
const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const ROUNDS = 310000;
async function keyFrom(password, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ROUNDS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function makeBackup(password) {
  if (!password) return JSON.stringify({ app: 'family-tree', version: 1, tree: db });
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(password, salt), new TextEncoder().encode(JSON.stringify(db)));
  return JSON.stringify({ app: 'family-tree', version: 1, locked: true, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data)) });
}
async function openBackup(text, password) {
  const f = JSON.parse(text);
  if (f.app !== 'family-tree') throw new Error('not a backup');
  if (!f.locked) return cleanDb(f.tree);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, await keyFrom(password, unb64(f.salt)), unb64(f.data));
  return cleanDb(JSON.parse(new TextDecoder().decode(plain)));
}

let backupFile = null;
async function prepareBackup() {
  const text = await makeBackup($('#pw').value);
  const day = new Date().toLocaleDateString('en-CA');
  backupFile = new File([text], `family-tree-backup-${day}.json`, { type: 'application/json' });
  /* a second tap is needed: iPhone only opens the share sheet straight from a tap */
  $('#backup-ready').innerHTML = '<button class="btn primary block" data-act="share">Save the backup file</button>';
}
async function shareBackup() {
  const done = () => { pref('lastBackup', new Date().toLocaleDateString()); render(); };
  if (navigator.canShare && navigator.canShare({ files: [backupFile] })) {
    try { await navigator.share({ files: [backupFile] }); done(); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(backupFile);
  a.download = backupFile.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  done();
}

function confirmRestore(tree) {
  const n = Object.keys(tree.people).length;
  ask('Replace your tree?', `The backup has ${n} ${n === 1 ? 'person' : 'people'}. The tree on this phone will be replaced.`, 'Replace it', async () => {
    db = tree; branch = null; view = null; collapsed.clear(); tab = 'tree'; await save(); render(); toast('Backup restored.');
  });
}
async function restore(file) {
  if (file.size > 80e6) return toast('That file is too large to be a backup.');
  const text = await file.text();
  let locked = false;
  try { locked = !!JSON.parse(text).locked; } catch (e) { return toast('That file is not a Family Tree backup.'); }
  if (!locked) {
    try { confirmRestore(await openBackup(text)); } catch (e) { toast('That file is not a Family Tree backup.'); }
    return;
  }
  sheet('<form class="stack" id="unlock"><h2>This backup has a password</h2><div><label for="rpw">Password</label><input type="password" id="rpw" autocomplete="current-password"></div><button class="btn primary">Open backup</button></form>', 'Backup password');
  $('#unlock').onsubmit = async e => {
    e.preventDefault();
    try { confirmRestore(await openBackup(text, $('#rpw').value)); } catch (err) { toast('That password did not open the backup.'); }
  };
}

/* ---------- a made-up family to try things out ---------- */
function sample() {
  const d = blank();
  d.title = 'Sample family';
  const add = (id, given, family, birth, avatar, more) => { d.people[id] = Object.assign(newPerson(), { id, given, family, birth, avatar }, more); };
  add('prosa', 'Rosa', 'Moreno', '1946', 'rosa', { bornAs: 'Castillo', bornIn: 'Hermosillo, Mexico', livesIn: 'Tucson, Arizona', phone: '(520) 555-0142', story: 'Ran a bakery for 22 years.', source: 'Told by Ana' });
  add('pluis', 'Luis', 'Moreno', '1944', 'henrik', { death: '2021', passed: true, bornIn: 'Nogales, Arizona', diedIn: 'Tucson, Arizona' });
  add('pjune', 'June', 'Park', '1945', 'grace'); add('pken', 'Ken', 'Park', '1942', 'samuel');
  add('plia', 'Lia', 'Moreno', '1974', 'folake'); add('pteo', 'Teo', 'Moreno', '1973', 'anders');
  add('pana', 'Ana', 'Park', '1970', 'marisol', { bornAs: 'Moreno' }); add('pben', 'Ben', 'Park', '1969', 'tunde'); add('pmei', 'Mei', 'Park', '1976', 'marisol');
  add('pnico', 'Nico', 'Moreno', '2016', 'jon'); add('psol', 'Sol', 'Moreno', '2025', 'kai');
  add('pmaya', 'Maya', 'Park', '1998', 'folake'); add('pjo', 'Jo', 'Park', '2015', 'ines');
  const u = (id, color, partners, children) => d.unions.push({ id, color, partners, children });
  u('u1', 2, ['prosa', 'pluis'], ['pana', 'pteo']); u('u2', 0, ['pjune', 'pken'], ['pben', 'pmei']);
  u('u3', 3, ['plia', 'pteo'], ['pnico', 'psol']); u('u4', 4, ['pana', 'pben'], ['pmaya', 'pjo']);
  d.me = 'pmaya';
  return d;
}

/* ---------- events ---------- */
const actions = {
  first: () => openForm(newPerson()),
  add: () => {
    if (!Object.keys(db.people).length) return openForm(newPerson());
    const me = db.people[db.me];
    sheet(`<div class="stack"><h2>Add someone</h2><p class="muted">To connect a relative, start from someone they are related to.</p>
      ${me ? `<button class="btn primary" data-act="relative" data-id="${me.id}">A relative of mine</button>` : ''}
      <button class="btn" data-act="first">Someone not connected yet</button><button class="btn" data-act="close">Pick a person on the tree instead</button></div>`, 'Add someone');
  },
  sample: () => { branch = null; mine = mine || db; db = sample(); view = null; undo = null; collapsed.clear(); tab = 'tree'; closeSheet(); render(); toast('This is a demo. Nothing here is saved.'); },
  leavedemo: () => { branch = null; db = mine; mine = null; view = null; undo = null; collapsed.clear(); tab = 'home'; $('#toast').hidden = true; closeSheet(); render(); },
  print: el => makePicture(el.dataset.id).catch(() => toast('The picture could not be made.')),
  sharepicture: () => shareFile(picture),
  close: closeSheet,
  links: el => openLinks(el.dataset.id),
  parents: el => openParents(el.dataset.id),
  checklinks: openCheck,
  unlink: el => unlink(el.dataset.id, el.dataset.other, el.dataset.role),
  past: async el => {
    const u = unionOfPair(el.dataset.id, el.dataset.other);
    if (u.past) delete u.past; else u.past = true;
    await save(); render(); openLinks(el.dataset.id);
  },
  branches: openBranches,
  branch: el => { branch = el.dataset.id; collapsed.clear(); view = null; tab = 'tree'; closeSheet(); render(); },
  everyone: () => { branch = null; view = null; closeSheet(); render(); },
  open: el => openProfile(el.dataset.id),
  edit: el => openForm(db.people[el.dataset.id]),
  relative: el => openRelative(el.dataset.id),
  kind: el => openKind(el.dataset.kind, el.dataset.id),
  newlink: el => {
    const { kind, id } = el.dataset;
    const full = !$('#via') || $('#via').value === 'same';
    const apply = linker(kind, id), p = newPerson();
    if (kind === 'child' || (kind === 'sibling' && full)) p.family = db.people[id].family;
    openForm(p, { apply, after: other => followUp(kind, id, other), label: `${WORDS[kind]} of ${fullName(db.people[id])}` });
  },
  oldlink: async el => {
    const other = $('#existing').value;
    if (!other) return toast('Choose who to connect first.');
    const before = JSON.stringify(db), had = mixedUp(db).length;
    linker(el.dataset.kind, el.dataset.id)(other);
    if (mixedUp(db).length > had) {
      db = JSON.parse(before); closeSheet(); render();
      return toast('Not connected: those two are already related in a way that rules this out.');
    }
    showIfHidden(other);
    closeSheet(); view = null; collapsed.clear(); await save(); render();
    if (!followUp(el.dataset.kind, el.dataset.id, other)) toast('Connected.');
  },
  thisisme: async el => { db.me = el.dataset.id; await save(); render(); openProfile(el.dataset.id); },
  delete: el => ask('Delete this person?', `${fullName(db.people[el.dataset.id])} and their connections will be removed. Relatives linked only through them may become separate.`, 'Delete', () => removePerson(el.dataset.id)),
  undo: async () => { if (!undo) return; db = JSON.parse(undo); undo = null; view = null; $('#toast').hidden = true; await save(); render(); },
  avatar: el => {
    editing.p.avatar = el.dataset.id; editing.p.photo = '';
    $('#preview').innerHTML = face(editing.p, 'big');
    document.querySelectorAll('.avatars button').forEach(b => b.setAttribute('aria-pressed', b === el));
  },
  nophoto: () => { editing.p.photo = ''; $('#preview').innerHTML = face(editing.p, 'big'); },
  fit, findme: () => centreOn(db.me),
  group: el => { groupBy = el.dataset.id; render(); },
  usethen: el => { $('#f-' + el.dataset.id).value = el.dataset.name; showThen(el.dataset.id); },
  reload: () => location.reload(),
  checkupdate: async () => {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg.update();
      toast(reg.installing || reg.waiting ? 'Downloading the new version…' : 'You have the newest version.');
    } catch (e) { toast('Connect to the internet to check.'); }
  },
  backup: () => prepareBackup().catch(() => toast('The backup could not be made.')),
  share: shareBackup,
  erase: () => ask('Erase everything?', 'Every person and photo will be removed from this phone. Only a backup file can bring them back.', 'Erase everything', async () => {
    db = blank(); branch = null; view = null; collapsed.clear(); tab = 'home'; await save(); render();
  }),
};

document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab]');
  if (t) {
    if (t.dataset.tab === 'add') return actions.add();
    tab = t.dataset.tab; return render();
  }
  const a = e.target.closest('[data-act]');
  if (a && actions[a.dataset.act]) actions[a.dataset.act](a);
});
document.addEventListener('input', e => {
  if (e.target.id === 'search') { search = e.target.value; $('#results').innerHTML = results(); }
  for (const [k, date] of Object.entries(WHEN)) if (e.target.id === 'f-' + k || e.target.id === 'f-' + date) showThen(k);
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.id === 'photo' && el.files[0]) {
    try { editing.p.photo = await readPhoto(el.files[0]); $('#preview').innerHTML = face(editing.p, 'big'); }
    catch (err) { toast('That photo could not be opened.'); }
  }
  if (el.id === 'restore' && el.files[0]) restore(el.files[0]);
  if (el.id === 'textSize') { pref('textSize', el.value); document.documentElement.style.fontSize = el.value + '%'; }
  if (el.id === 'treeName') { db.title = el.value.trim() || 'My family'; await save(); $('#title').textContent = db.title; }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
window.addEventListener('resize', () => { if (tab === 'tree' && !editing) fit(); });

(async () => {
  document.documentElement.style.fontSize = (parseInt(pref('textSize'), 10) || 100) + '%';
  try {
    idb = await openStore();
    const stored = await run('readonly', s => s.get('tree'));
    if (stored) db = stored;
    fillBlanks(db);
    mergeCouples(db);
  } catch (e) {
    $('main').innerHTML = '<div class="view"><div class="empty"><h2>Storage is not available</h2><p>Open this outside Private Browsing, then try again.</p></div></div>';
    return;
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if (document.fonts) await document.fonts.ready;
  render();
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) $('#newversion').hidden = false; });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      // the app often wakes from the background without restarting, so look again each time
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
      return reg.update();
    }).catch(() => {});
  }
})();
