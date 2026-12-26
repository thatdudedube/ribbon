/* Stress test for who owes whom. Thousands of random families of gifts, splits and payments (including the
   messy cases: double-tapped saves, splits changed after paying, gifts moved between years, payments to the
   wrong person, deleted gifts) are checked against a separate, deliberately plain working-out, plus rules that
   must always hold. Any failure prints the seed so it can be replayed. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const web = path.join(__dirname, "..", "web", "js");

let S, L;
test.before(async () => { ({ S } = await import(path.join(web, "state.js"))); L = await import(path.join(web, "logic.js")); });

const PEOPLE = ["Emeka", "Dube", "Chioma", "Toby", "Oluchi"];
const CIRCLE = ["Emeka", "Dube", "Chioma"];
const FOR = ["Emeka", "Dube", "Chioma", "Toby", "Oluchi", "Mum", "Dad", "Parents"];
const YEARS = [2025, 2026, 2027];
const pen = v => Math.round((Number(v) || 0) * 100) / 100;
const near = (a, b, tol = 0.004) => Math.abs(a - b) <= tol;

/* Small seeded random generator, so any failure can be replayed exactly. */
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function randomSplits(r) {
  const pick = a => a[Math.floor(r() * a.length)];
  const out = {};
  ["Emeka", "Dube", "Chioma", "Toby", "Oluchi", "Mum", "Dad"].forEach(rec => {
    const sp = {};
    (["Mum", "Dad"].includes(rec) ? CIRCLE : PEOPLE).forEach(p => { if (p === rec) return; sp[p] = pick([0, 10, 20, 25, 30, 33.3, 35, 37.5, 40, 50, 60, 70, 100]); });
    if (r() < 0.05) Object.keys(sp).forEach(k => { sp[k] = 0; }); /* nobody set */
    out[rec] = sp;
  });
  return out;
}
function scenario(seed) {
  const r = rng(seed), pick = a => a[Math.floor(r() * a.length)];
  const history = [{ fromYear: 0, carry: false, budgets: {}, splits: randomSplits(r) }];
  if (r() < 0.5) history.push({ fromYear: pick([2026, 2027]), carry: false, budgets: {}, splits: randomSplits(r) });
  const items = [];
  const n = 1 + Math.floor(r() * 14);
  for (let k = 0; k < n; k++) {
    const f = pick(FOR), status = pick(["idea", "claimed", "bought", "bought", "bought"]);
    const payers = (["Mum", "Dad", "Parents"].includes(f) ? CIRCLE : PEOPLE).filter(p => p !== f);
    items.push({ id: "i" + k, for: f, year: pick(YEARS), status, title: "Gift " + k, addedBy: "Dube",
      paidBy: status === "bought" ? pick([...payers, ...payers, ...payers, "", "Mum"]) : "",
      price: pick([0, null, 0.01, 9.99, 10, 33.33, 36, 52.5, 89.81, 100, 169.99, 250, "45.5", 1234.56]) });
  }
  const payments = [];
  const m = Math.floor(r() * 12);
  for (let k = 0; k < m; k++) {
    const it = pick(items), linked = r() < 0.65, copies = r() < 0.15 ? 2 + Math.floor(r() * 2) : 1;
    let p;
    if (linked) {
      const from = pick(PEOPLE), to = r() < 0.85 ? it.paidBy : pick(PEOPLE);
      const share = L ? null : null;
      p = { year: r() < 0.85 ? Number(it.year) : pick(YEARS), from, to, amount: pick([pen(Number(it.price) * 0.3), pen(Number(it.price) * 0.5), 10.8, 21.6, 52.5, 0, 7.5]), itemId: r() < 0.9 ? it.id : "deleted" };
    } else {
      const from = pick(PEOPLE); p = { year: pick(YEARS), from, to: pick(PEOPLE), amount: pick([5, 7.5, 15, 21.6, 40, 100.01]) };
    }
    for (let c = 0; c < copies; c++) payments.push(Object.assign({ id: `p${k}_${c}`, createdAt: `2026-12-${String(1 + k).padStart(2, "0")}T10:0${c}` }, p));
  }
  return { config: { history }, items, payments };
}
function load(sc, year = 2026, me = "Dube") {
  Object.assign(S, { me, year, readonly: false, config: sc.config, items: sc.items, payments: sc.payments, picks: [], proposals: [], prefs: {}, comments: [] });
}

/* The plain working-out, written separately from the app's. Returns owe[a][b] for one year. */
function reference(sc, year) {
  const splitsFor = y => { let best = sc.config.history[0]; sc.config.history.forEach(e => { if (e.fromYear <= y) best = e; }); return best.splits; };
  const splitOf = (i) => {
    const all = splitsFor(Number(i.year));
    if (i.for !== "Parents") return all[i.for] || {};
    const m = all.Mum || {}, d = all.Dad || {}, o = {}; CIRCLE.forEach(p => { o[p] = Math.round(((Number(m[p]) || 0) + (Number(d[p]) || 0)) / 2 * 10) / 10; }); return o;
  };
  const owe = {}; PEOPLE.forEach(a => { owe[a] = {}; PEOPLE.forEach(b => { owe[a][b] = 0; }); });
  const used = new Set();
  for (const i of sc.items) {
    if (i.status !== "bought" || !PEOPLE.includes(i.paidBy) || !(Number(i.price) > 0)) continue;
    const sp = splitOf(i); let tot = 0; for (const k in sp) tot += Number(sp[k]) || 0; if (!tot) tot = 100;
    for (const p of PEOPLE) {
      if (p === i.paidBy) continue;
      if (["Mum", "Dad", "Parents"].includes(i.for) && !CIRCLE.includes(p)) continue; /* never a share */
      const linked = sc.payments.filter(x => x.itemId === i.id && x.from === p && x.to === i.paidBy);
      linked.forEach(x => used.add(x.id));
      if (linked.length) continue; /* settled, whatever was paid */
      if (Number(i.year) !== year || !(Number(sp[p]) > 0)) continue;
      owe[p][i.paidBy] += pen(pen(i.price) * Number(sp[p]) / tot);
    }
  }
  for (const x of sc.payments) {
    if (used.has(x.id) || Number(x.year) !== year || !PEOPLE.includes(x.from) || !PEOPLE.includes(x.to) || x.from === x.to || !(pen(x.amount) > 0)) continue;
    owe[x.from][x.to] -= pen(x.amount);
  }
  return owe;
}
const bal = (owe, a, b) => pen(owe[a][b] - owe[b][a]); /* > 0: a owes b */
function pairBal(a, b) { const pr = L.pairOf(a, b); if (!pr) return 0; return (pr.from === a ? pr.amt : -pr.amt) || 0; }

/* What the app's buttons write, copied from app.js so the tests follow the same steps. */
const act = {
  sharePaid(i, p) { if (L.sharePayment(i, p)) return; const sh = L.sharesOf(i).find(s => s.p === p); if (!sh || !i.paidBy) return;
    S.payments.push({ id: "n" + S.payments.length + Math.random(), year: Number(i.year), from: p, to: i.paidBy, amount: pen(sh.amt), itemId: i.id, createdAt: "2026-12-20" }); },
  undo(i, p) { const ids = new Set(L.sharePayments(i, p).map(x => x.id)); S.payments = S.payments.filter(x => !ids.has(x.id)); },
  pairAll(a, b) { const pr = L.pairOf(a, b); if (!pr) return; pr.lines.filter(l => l.kind === "item" && !l.paid).forEach(l => act.sharePaid(l.i, l.from)); }
};

const RUNS = Number(process.env.MONEY_RUNS) || 3000;

test(`who owes whom matches a separate working-out across ${RUNS} random families`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const sc = scenario(seed);
    for (const year of YEARS) {
      load(sc, year);
      const ref = reference(sc, year), net = L.ledger().net;
      for (let x = 0; x < PEOPLE.length; x++) for (let y = x + 1; y < PEOPLE.length; y++) {
        const a = PEOPLE[x], b = PEOPLE[y];
        assert.ok(near(pairBal(a, b), bal(ref, a, b)), `seed ${seed} year ${year}: ${a}/${b} app ${pairBal(a, b)} vs ${bal(ref, a, b)}`);
        const pr = L.pairOf(a, b);
        if (pr) { /* the headline is exactly what the listed lines add up to */
          const sum = pen(pr.lines.reduce((s, l) => s + (l.from === a ? 1 : -1) * (l.kind === "item" ? (l.paid ? 0 : l.amt) : -l.amt), 0));
          assert.ok(near(sum, pairBal(a, b)), `seed ${seed}: lines don't add up for ${a}/${b}`);
        }
      }
      /* each person's total matches the sum of their pairs, and everything cancels out */
      PEOPLE.forEach(p => { const fromPairs = PEOPLE.filter(q => q !== p).reduce((s, q) => s - pairBal(p, q), 0); assert.ok(near(net[p], fromPairs, 0.02), `seed ${seed} year ${year}: ${p} net ${net[p]} vs pairs ${fromPairs}`); });
      assert.ok(near(PEOPLE.reduce((s, p) => s + net[p], 0), 0, 0.02), `seed ${seed}: totals don't cancel`);
      /* the suggested transfers clear everyone */
      const after = Object.assign({}, net); L.ledger().transfers.forEach(t => { after[t.from] += t.amt; after[t.to] -= t.amt; });
      PEOPLE.forEach(p => assert.ok(near(after[p], 0, 0.03), `seed ${seed}: transfers leave ${p} at ${after[p]}`));
    }
  }
});

test(`every payment is either settling a gift or listed, never silently counted (${RUNS} families)`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const sc = scenario(seed);
    for (const year of YEARS) {
      load(sc, year);
      const lines = L.moneyLines(year), listed = new Set(lines.filter(l => l.kind === "pay").map(l => l.p.id));
      const settling = new Set(); S.items.filter(L.moneyItem).forEach(i => PEOPLE.forEach(p => L.sharePayments(i, p).forEach(x => settling.add(x.id))));
      sc.payments.filter(x => Number(x.year) === year).forEach(x => {
        const counts = PEOPLE.includes(x.from) && PEOPLE.includes(x.to) && x.from !== x.to && pen(x.amount) > 0;
        if (settling.has(x.id)) assert.ok(!listed.has(x.id), `seed ${seed}: payment ${x.id} counted twice`);
        else if (counts) assert.ok(listed.has(x.id), `seed ${seed}: payment ${x.id} counts but isn't shown`);
      });
    }
  }
});

test(`shares of a gift never go negative and add up to the price (${RUNS} families)`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const sc = scenario(seed); load(sc);
    sc.items.filter(L.moneyItem).forEach(i => {
      const sh = L.sharesOf(i); sh.forEach(s => assert.ok(s.amt >= 0, `seed ${seed}: negative share`));
      const anyLocked = sh.some(s => s.locked), payerIn = sh.some(s => s.p === i.paidBy);
      if (!anyLocked && payerIn) assert.ok(near(sh.reduce((a, s) => a + s.amt, 0), pen(i.price)), `seed ${seed}: shares of ${i.id} don't add up`);
      if (anyLocked && payerIn) { const total = sh.reduce((a, s) => a + s.amt, 0); assert.ok(near(total, pen(i.price)) || total > pen(i.price), `seed ${seed}: locked shares lost money on ${i.id}`); }
    });
  }
});

test(`"Mark everything as paid" squares the gifts and pressing it twice changes nothing (${RUNS} families)`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const sc = scenario(seed); load(sc);
    act.pairAll("Dube", "Chioma");
    const pr = L.pairOf("Dube", "Chioma");
    if (pr) {
      assert.ok(pr.lines.filter(l => l.kind === "item").every(l => l.paid), `seed ${seed}: something left unpaid`);
      const onlyPays = pen(pr.lines.filter(l => l.kind === "pay").reduce((s, l) => s + (l.from === "Dube" ? 1 : -1) * -l.amt, 0));
      assert.ok(near(pairBal("Dube", "Chioma"), onlyPays), `seed ${seed}: after marking all paid, only one-off payments should remain`);
    }
    const before = S.payments.length, b1 = pairBal("Dube", "Chioma");
    act.pairAll("Dube", "Chioma");
    assert.strictEqual(S.payments.length, before, `seed ${seed}: second press added payments`);
    assert.strictEqual(pairBal("Dube", "Chioma"), b1);
  }
});

test(`changing the split after someone's paid doesn't touch what they paid; unpaid shares follow the new split (${RUNS} families)`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const sc = scenario(seed); load(sc);
    act.pairAll("Dube", "Emeka"); act.pairAll("Dube", "Chioma"); act.pairAll("Emeka", "Chioma");
    const paidBefore = L.moneyLines().filter(l => l.kind === "item" && l.paid).map(l => `${l.i.id}:${l.from}:${l.amt}`).sort();
    S.config = { history: [{ fromYear: 0, carry: false, budgets: {}, splits: randomSplits(rng(seed * 7 + 1)) }] };
    const after = L.moneyLines();
    const paidAfter = after.filter(l => l.kind === "item" && l.paid).map(l => `${l.i.id}:${l.from}:${l.amt}`).sort();
    assert.deepStrictEqual(paidAfter, paidBefore, `seed ${seed}: a split change moved money that was already paid`);
    /* anything owed now is a share nobody had paid, at the new split */
    after.filter(l => l.kind === "item" && !l.paid).forEach(l => {
      const sp = S.config.history[0].splits[l.i.for === "Parents" ? "Mum" : l.i.for] || {};
      assert.ok(l.i.for === "Parents" || Number(sp[l.from]) > 0, `seed ${seed}: owed without a share in the new split`);
    });
  }
});

test(`Undo brings a share back at the current split, even after a double-tapped save (${RUNS} families)`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const sc = scenario(seed); load(sc);
    const i = S.items.find(x => L.moneyItem(x) && Number(x.year) === 2026); if (!i) continue;
    const debtor = L.sharesOf(i).find(s => s.p !== i.paidBy && s.amt >= 0.005 && !s.locked); if (!debtor) continue;
    const want = debtor.amt, before = pairBal(debtor.p, i.paidBy);
    act.sharePaid(i, debtor.p); S.payments.push(Object.assign({}, L.sharePayment(i, debtor.p), { id: "dupe" })); /* double tap */
    assert.ok(near(pairBal(debtor.p, i.paidBy), pen(before - want)), `seed ${seed}: paying (twice) should take off exactly one share`);
    act.undo(i, debtor.p);
    assert.ok(near(pairBal(debtor.p, i.paidBy), before), `seed ${seed}: Undo didn't restore the share`);
    assert.ok(!L.sharePayment(i, debtor.p), `seed ${seed}: Undo left a copy behind`);
  }
});

test("worked example: the tree, the sunglasses and a payment to the wrong person", () => {
  const sc = { config: { history: [{ fromYear: 0, carry: false, budgets: {}, splits: { Emeka: { Dube: 70, Chioma: 30 }, Mum: { Emeka: 35, Dube: 35, Chioma: 30 }, Dube: {}, Chioma: {}, Dad: {} } }] },
    items: [{ id: "tree", for: "Emeka", year: 2026, status: "bought", paidBy: "Dube", price: 36 }, { id: "sun", for: "Mum", year: 2026, status: "bought", paidBy: "Dube", price: 150 }],
    payments: [] };
  load(sc);
  assert.strictEqual(pairBal("Chioma", "Dube"), 55.8, "Chioma owes 30% of 36 plus 30% of 150");
  sc.payments.push({ id: "a", year: 2026, from: "Chioma", to: "Dube", amount: 10.8, itemId: "tree" }, { id: "b", year: 2026, from: "Chioma", to: "Dube", amount: 10.8, itemId: "tree" }, { id: "c", year: 2026, from: "Chioma", to: "Dube", amount: 10.8, itemId: "tree" });
  assert.strictEqual(pairBal("Chioma", "Dube"), 45, "three copies of the tree payment count once");
  sc.payments.push({ id: "d", year: 2026, from: "Chioma", to: "Emeka", amount: 45, itemId: "sun" });
  assert.strictEqual(pairBal("Chioma", "Dube"), 45, "paying Emeka doesn't settle what she owes Dube");
  assert.strictEqual(pairBal("Emeka", "Chioma"), 45, "Emeka now owes Chioma the 45 she sent him by mistake");
  sc.items[1].year = 2027; /* sunglasses moved to next year's birthday */
  load(sc, 2026); assert.strictEqual(pairBal("Chioma", "Dube"), 0);
  load(sc, 2027); assert.strictEqual(pairBal("Chioma", "Dube"), 45);
});

/* What Toby or Oluchi's phone receives: no gifts for Victor and Theresa, no payments between other people.
   Whatever involves them must come out exactly as it does on the full data. */
test(`Toby and Oluchi see the same money with them as everyone else does, on filtered data (${RUNS} families)`, () => {
  for (let seed = 1; seed <= RUNS; seed++) {
    const sc = scenario(seed);
    for (const year of YEARS) {
      load(sc, year, "Dube");
      const full = {}; PEOPLE.forEach(a => PEOPLE.forEach(b => { if (a !== b) full[a + b] = pairBal(a, b); }));
      for (const cousin of ["Toby", "Oluchi"]) {
        const items = sc.items.filter(i => !["Mum", "Dad", "Parents"].includes(i.for)), payments = sc.payments.filter(p => p.from === cousin || p.to === cousin);
        Object.assign(S, { me: cousin, items, payments });
        PEOPLE.filter(p => p !== cousin).forEach(o => assert.ok(near(pairBal(cousin, o), full[cousin + o]), `seed ${seed} ${year}: ${cousin}/${o} ${pairBal(cousin, o)} vs ${full[cousin + o]}`));
        assert.ok(L.pairs().every(pr => pr.a === cousin || pr.b === cousin), `seed ${seed}: ${cousin} sees other people's pairs`);
        L.moneyLines(year).forEach(l => { const i = l.i || {}; assert.ok(!["Mum", "Dad", "Parents"].includes(i.for), `seed ${seed}: a parents' gift reached ${cousin}`); });
      }
    }
  }
});
