'use strict';
/* Pure data helpers and tree layout. No DOM in here. */
const NODE_W = 92, NODE_H = 144, PAIR_GAP = 12, BLOCK_GAP = 28, ROW = 242;

const parentUnion = (db, id) => db.unions.find(u => u.children.includes(id));
const unionsOf = (db, id) => db.unions.filter(u => u.partners.includes(id));
const parentsOf = (db, id) => (parentUnion(db, id) || { partners: [] }).partners;
const childrenOf = (db, id) => unionsOf(db, id).flatMap(u => u.children);
const partnersOf = (db, id) => unionsOf(db, id).flatMap(u => u.partners.filter(p => p !== id));
const siblingsOf = (db, id) => (parentUnion(db, id) || { children: [] }).children.filter(c => c !== id);

/* blended families, worked out from who is a partner of whom */
const unique = list => [...new Set(list)];
const stepParentsOf = (db, id) => unique(parentsOf(db, id).flatMap(p => partnersOf(db, p))).filter(x => !parentsOf(db, id).includes(x));
const halfSiblingsOf = (db, id) => unique(parentsOf(db, id).flatMap(p => childrenOf(db, p))).filter(x => x !== id && !siblingsOf(db, id).includes(x));
const stepSiblingsOf = (db, id) => {
  const known = [id, ...siblingsOf(db, id), ...halfSiblingsOf(db, id)];
  return unique(stepParentsOf(db, id).flatMap(p => childrenOf(db, p))).filter(x => !known.includes(x));
};
const stepChildrenOf = (db, id) => unique(partnersOf(db, id).flatMap(p => childrenOf(db, p))).filter(x => !childrenOf(db, id).includes(x));

const pastPartners = (db, a, b) => db.unions.some(u => u.past && u.partners.includes(a) && u.partners.includes(b));

/* Removing a link never removes a person. */
const tidyUnions = db => { db.unions = db.unions.filter(u => u.partners.length && (u.partners.length === 2 || u.children.length)); };
const soloUnion = (db, id, except) => db.unions.find(u => u !== except && u.partners.length === 1 && u.partners[0] === id);
function unlinkChild(db, child, parent) {
  const u = db.unions.find(x => x.children.includes(child) && x.partners.includes(parent));
  if (!u) return;
  u.children = u.children.filter(c => c !== child);
  const other = u.partners.find(p => p !== parent); // stays their parent
  if (other) {
    let solo = soloUnion(db, other, u);
    if (!solo) db.unions.push(solo = { id: 'u' + Math.random().toString(36).slice(2, 10), partners: [other], children: [], color: u.color });
    solo.children.push(child);
  }
  tidyUnions(db);
}
/* keep = the partner any shared children stay with. */
function unlinkPartners(db, unionId, keep) {
  const u = db.unions.find(x => x.id === unionId);
  if (!u) return;
  const solo = soloUnion(db, keep, u);
  if (solo) { solo.children.push(...u.children); u.children = []; }
  u.partners = u.children.length ? [keep] : [];
  delete u.past;
  tidyUnions(db);
}

/* One side of the family: the person, everyone above them, everyone descended from any of those, and their partners */
function branchOf(db, root) {
  const blood = new Set(ancestors(db, root).keys());
  for (const id of blood) for (const c of childrenOf(db, id)) blood.add(c);
  const shown = new Set(blood);
  for (const id of blood) for (const p of partnersOf(db, id)) shown.add(p);
  return shown;
}
function onlyPeople(db, keep) {
  const people = {};
  for (const id of keep) if (db.people[id]) people[id] = db.people[id];
  const unions = db.unions
    .map(u => Object.assign({}, u, { partners: u.partners.filter(p => people[p]), children: u.children.filter(c => people[c]) }))
    .filter(u => u.partners.length);
  return Object.assign({}, db, { people, unions });
}

/* id -> number of generations up, including the person at 0 */
function ancestors(db, id) {
  const seen = new Map([[id, 0]]), queue = [id];
  while (queue.length) {
    const p = queue.shift();
    for (const a of parentsOf(db, p)) if (!seen.has(a)) { seen.set(a, seen.get(p) + 1); queue.push(a); }
  }
  return seen;
}

function bloodRelation(db, me, other) {
  const mine = ancestors(db, me), theirs = ancestors(db, other);
  let best = null;
  for (const [id, up] of mine) {
    if (!theirs.has(id)) continue;
    const down = theirs.get(id);
    if (!best || up + down < best[0] + best[1]) best = [up, down];
  }
  if (!best) return null;
  const [up, down] = best;
  const great = n => 'great-'.repeat(Math.max(0, n));
  if (!up && !down) return 'self';
  if (!down) return up === 1 ? 'parent' : great(up - 2) + 'grandparent';
  if (!up) return down === 1 ? 'child' : great(down - 2) + 'grandchild';
  if (up === 1 && down === 1) return 'sibling';
  if (down === 1) return great(up - 2) + 'aunt or uncle';
  if (up === 1) return great(down - 2) + 'niece or nephew';
  const degree = ['first', 'second', 'third', 'fourth'][Math.min(up, down) - 2] || 'distant';
  const removed = Math.abs(up - down);
  return degree + ' cousin' + (removed ? ', ' + removed + ' removed' : '');
}

function relationLabel(db, me, other) {
  if (!me || !db.people[me]) return '';
  if (me === other) return 'You';
  const blood = bloodRelation(db, me, other);
  if (blood) return 'Your ' + blood;
  if (partnersOf(db, me).includes(other)) return pastPartners(db, me, other) ? 'Your separated partner' : 'Your partner';
  for (const p of partnersOf(db, other)) {
    const r = bloodRelation(db, me, p);
    if (r && r !== 'self') return 'Your ' + r + '’s partner';
  }
  for (const p of partnersOf(db, me)) {
    const r = bloodRelation(db, p, other);
    if (r) return 'Your partner’s ' + r;
  }
  return '';
}

/* People folded away under collapsed unions */
function hiddenPeople(db, collapsed) {
  const hidden = new Set();
  const queue = db.unions.filter(u => collapsed.has(u.id)).flatMap(u => u.children);
  while (queue.length) {
    const id = queue.shift();
    if (hidden.has(id)) continue;
    hidden.add(id);
    for (const u of unionsOf(db, id)) {
      for (const p of u.partners) if (p !== id && !parentUnion(db, p)) queue.push(p);
      queue.push(...u.children);
    }
  }
  return hidden;
}

const yearOf = s => { const m = /\b(1[5-9]\d\d|20\d\d)\b/.exec(s || ''); return m ? +m[1] : 9999; };

/* Keep the order, stay as close as possible to the wanted positions, never overlap. */
function spread(blocks) {
  let offset = 0;
  const stacks = [];
  for (const b of blocks) {
    b.offset = offset;
    offset += b.width + BLOCK_GAP;
    let s = { sum: b.want - b.offset, n: 1, list: [b] };
    while (stacks.length && stacks[stacks.length - 1].sum / stacks[stacks.length - 1].n >= s.sum / s.n) {
      const t = stacks.pop();
      s = { sum: t.sum + s.sum, n: t.n + s.n, list: t.list.concat(s.list) };
    }
    stacks.push(s);
  }
  for (const s of stacks) for (const b of s.list) b.x = s.sum / s.n + b.offset;
}

function layoutTree(db, collapsed) {
  const hidden = hiddenPeople(db, collapsed);
  const ids = Object.keys(db.people).filter(id => !hidden.has(id));
  const unions = db.unions
    .map(u => ({ id: u.id, color: u.color, past: !!u.past, partners: u.partners.filter(p => !hidden.has(p)),
      children: u.children.filter(c => !hidden.has(c)), folded: collapsed.has(u.id) ? countHidden(db, u, hidden) : 0 }))
    .filter(u => u.partners.length);

  /* generations: partners share a row, children sit one row below their parents (so brothers and sisters are level).
     Join people into groups one link at a time, each person remembering how many rows they are below the group's leader. */
  const lead = new Map(ids.map(id => [id, id])), below = new Map(ids.map(id => [id, 0]));
  const find = id => {
    const up = lead.get(id);
    if (up === id) return id;
    const top = find(up);
    if (up !== top) below.set(id, below.get(id) + below.get(up));
    lead.set(id, top);
    return top;
  };
  const join = (a, b, step) => { // b belongs `step` rows below a
    const ta = find(a), tb = find(b);
    if (ta === tb) return;
    lead.set(tb, ta);
    below.set(tb, below.get(a) + step - below.get(b));
  };
  // blood lines first, so a couple from different generations is the link that gives way
  for (const u of unions) for (const c of u.children) for (const p of u.partners) join(p, c, 1);
  for (const u of unions) for (const p of u.partners) join(u.partners[0], p, 0);
  const top = new Map();
  for (const id of ids) { const t = find(id); top.set(t, Math.min(top.has(t) ? top.get(t) : 0, below.get(id))); }
  const gen = new Map(ids.map(id => [id, below.get(id) - top.get(find(id))]));
  // whatever happens, a child is drawn below both parents (unless the links go in a circle)
  const under = unions.map(u => u.children.filter(c => u.partners.every(p => !ancestors(db, p).has(c))));
  for (let pass = 0, changed = true; changed && pass < ids.length; pass++) {
    changed = false;
    unions.forEach((u, i) => {
      const g = Math.max(...u.partners.map(p => gen.get(p)));
      for (const c of under[i]) if (gen.get(c) <= g) { gen.set(c, g + 1); changed = true; }
    });
  }

  /* partners in the same row form one block; walk families in order so lines rarely cross */
  const blockOf = new Map(), rows = [];
  const makeBlock = start => {
    const members = [], walk = id => {
      if (members.includes(id) || blockOf.has(id)) return;
      members.push(id);
      for (const u of unions) if (u.partners.includes(id)) u.partners.forEach(p => { if (gen.get(p) === gen.get(id)) walk(p); });
    };
    walk(start);
    /* someone with several partners sits in the middle */
    if (members.length > 2) {
      const count = id => unions.filter(u => u.partners.length === 2 && u.partners.includes(id)).length;
      const hub = members.reduce((a, b) => count(b) > count(a) ? b : a);
      const rest = members.filter(m => m !== hub);
      rest.splice(Math.ceil(rest.length / 2), 0, hub);
      members.splice(0, members.length, ...rest);
    }
    const b = { members, gen: gen.get(start), width: members.length * NODE_W + (members.length - 1) * PAIR_GAP, x: 0, want: 0 };
    members.forEach(m => blockOf.set(m, b));
    (rows[b.gen] = rows[b.gen] || []).push(b);
    return b;
  };
  const byBirth = (a, b) => yearOf(db.people[a].birth) - yearOf(db.people[b].birth);
  const visit = id => {
    if (blockOf.has(id)) return;
    const b = makeBlock(id);
    for (const m of b.members) for (const u of unions) if (u.partners.includes(m)) u.children.slice().sort(byBirth).forEach(visit);
  };
  ids.filter(id => !parentUnion(db, id)).sort((a, b) => gen.get(a) - gen.get(b)).forEach(visit);
  ids.forEach(visit);
  for (let g = 0; g < rows.length; g++) rows[g] = rows[g] || [];

  const pos = new Map();
  const place = b => b.members.forEach((m, i) => pos.set(m, b.x + i * (NODE_W + PAIR_GAP) + NODE_W / 2));
  rows.forEach(row => { let x = 0; row.forEach(b => { b.x = x; x += b.width + BLOCK_GAP; place(b); }); });

  const avg = a => a.reduce((s, v) => s + v, 0) / a.length;
  const mid = u => avg(u.partners.map(p => pos.get(p)));
  const wanted = (b, useParents, useChildren) => {
    const out = [];
    b.members.forEach((m, i) => {
      const at = i * (NODE_W + PAIR_GAP) + NODE_W / 2;
      const up = unions.find(u => u.children.includes(m));
      if (useParents && up) out.push(mid(up) - at);
    });
    if (useChildren) for (const u of unions) {
      if (!u.children.length || !u.partners.every(p => blockOf.get(p) === b)) continue;
      const inside = avg(u.partners.map(p => b.members.indexOf(p) * (NODE_W + PAIR_GAP) + NODE_W / 2));
      out.push(avg(u.children.map(c => pos.get(c))) - inside);
    }
    return out.length ? avg(out) : b.x;
  };
  const orient = b => {
    if (b.members.length !== 2) return;
    const px = b.members.map(m => { const u = unions.find(v => v.children.includes(m)); return u ? mid(u) : null; });
    const [a, z] = px, centre = b.x + b.width / 2;
    if ((a !== null && z !== null && a > z) || (a !== null && z === null && a > centre) || (z !== null && a === null && z < centre)) {
      b.members.reverse(); place(b);
    }
  };
  const sweep = (order, useParents, useChildren, reorder) => {
    for (const g of order) {
      const row = rows[g];
      row.forEach(b => { b.want = wanted(b, useParents, useChildren); });
      if (reorder) row.sort((a, b) => (a.want + a.width / 2) - (b.want + b.width / 2));
      spread(row);
      row.forEach(b => { place(b); orient(b); });
    }
  };
  const down = rows.map((_, i) => i), up = down.slice().reverse();
  for (let i = 0; i < 4; i++) { sweep(down, true, false, true); sweep(up, false, true, false); }
  for (let i = 0; i < 6; i++) { sweep(down, true, true, false); sweep(up, true, true, false); }

  const nodes = ids.map(id => ({ id, x: pos.get(id) - NODE_W / 2, y: gen.get(id) * ROW }));
  return { nodes, unions, pos, gen };
}

function countHidden(db, union, hidden) {
  const seen = new Set(), queue = union.children.slice();
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id) || !hidden.has(id)) continue;
    seen.add(id);
    for (const u of unionsOf(db, id)) queue.push(...u.partners, ...u.children);
  }
  return seen.size;
}

/* Would linking parent -> child make someone their own ancestor? */
const wouldLoop = (db, parent, child) => parent === child || ancestors(db, parent).has(child);

/* Links that cannot all be true, such as one person listed as both partner and child. */
function mixedUp(db) {
  const found = new Map();
  const add = (a, b, why) => { const key = [a, b].sort().join(' '); if (!found.has(key)) found.set(key, { a, b, why }); };
  for (const u of db.unions) {
    for (const p of u.partners) for (const c of u.children) if (ancestors(db, p).has(c)) add(c, p === c ? u.partners.find(x => x !== c) || c : p, 'loop');
    for (const a of u.partners) for (const b of u.partners) if (a < b) {
      if (ancestors(db, a).has(b) || ancestors(db, b).has(a)) add(a, b, 'line');
      else if (parentsOf(db, a).some(p => parentsOf(db, b).includes(p))) add(a, b, 'siblings');
    }
  }
  return [...found.values()];
}

/* Rebuild an untrusted backup from known fields only. Throws if it is not one of ours. */
const FIELDS = { given: 80, family: 80, bornAs: 80, birth: 40, death: 40, livesIn: 160, bornIn: 160, diedIn: 160, phone: 60, email: 160, story: 5000, source: 500 };
const AVATARS = ['rosa', 'grace', 'henrik', 'samuel', 'marisol', 'folake', 'anders', 'tunde', 'ines', 'jon', 'ife', 'kai', 'placeholder'];
const okId = s => typeof s === 'string' && /^p?u?[a-z0-9]{1,40}$/.test(s) && !(s in Object.prototype);

function cleanDb(raw) {
  if (!raw || typeof raw.people !== 'object' || !Array.isArray(raw.unions)) throw new Error('not a tree');
  const db = { people: {}, unions: [], me: null, title: String(raw.title || 'My family').slice(0, 80) };
  for (const [id, p] of Object.entries(raw.people)) {
    if (!okId(id) || !p || typeof p !== 'object') continue;
    const out = { id, avatar: AVATARS.includes(p.avatar) ? p.avatar : 'placeholder', passed: p.passed === true, photo: '' };
    for (const [k, max] of Object.entries(FIELDS)) out[k] = typeof p[k] === 'string' ? p[k].slice(0, max) : '';
    if (typeof p.photo === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(p.photo)) out.photo = p.photo;
    db.people[id] = out;
  }
  const has = id => okId(id) && Object.prototype.hasOwnProperty.call(db.people, id);
  const taken = new Set();
  for (const u of raw.unions) {
    if (!u || !okId(u.id) || !Array.isArray(u.partners) || !Array.isArray(u.children)) continue;
    const partners = [...new Set(u.partners.filter(has))].slice(0, 2);
    if (!partners.length) continue;
    const union = { id: u.id, partners, children: [], color: Math.abs(u.color | 0) % 5 };
    if (u.past === true && partners.length === 2) union.past = true;
    db.unions.push(union);
    for (const c of u.children) {
      if (!has(c) || taken.has(c) || partners.some(p => wouldLoop(db, p, c))) continue;
      taken.add(c); union.children.push(c);
    }
  }
  if (has(raw.me)) db.me = raw.me;
  return db;
}

if (typeof module !== 'undefined') module.exports = { mixedUp, unlinkChild, unlinkPartners, layoutTree, cleanDb, branchOf, onlyPeople, stepParentsOf, stepSiblingsOf, halfSiblingsOf, pastPartners, relationLabel, wouldLoop, NODE_W, NODE_H };
