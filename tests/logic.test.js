/* The rules that matter most: surprises never leak, and the money adds up. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const web = path.join(__dirname, "..", "web", "js");

let S, L;
test.before(async () => { ({ S } = await import(path.join(web, "state.js"))); L = await import(path.join(web, "logic.js")); });

const CONFIG = { history: [{ fromYear: 0, carry: true, budgets: { Emeka: 330, Dube: 330, Chioma: 330, Mum: 150, Dad: 150 },
  splits: { Emeka: { Dube: 70, Chioma: 30 }, Dube: { Emeka: 70, Chioma: 30 }, Chioma: { Emeka: 50, Dube: 50 }, Mum: { Emeka: 35, Dube: 35, Chioma: 30 }, Dad: { Emeka: 40, Dube: 40, Chioma: 20 } } }] };
const item = o => Object.assign({ year: 2026, status: "idea", title: "Thing", addedBy: o.for }, o);
function setup(me, items = [], extra = {}) {
  Object.assign(S, { me, year: 2026, readonly: false, config: CONFIG, items, payments: [], picks: [], proposals: [], prefs: {}, comments: [] }, extra);
  S.loaded.prefs = true;
}
const ids = list => list.map(i => i.id).sort();

test("on your own list you only see what you asked for", () => {
  setup("Chioma", [
    item({ id: "wish", for: "Chioma" }),
    item({ id: "surprise", for: "Chioma", addedBy: "Emeka" }),
    item({ id: "removed", for: "Chioma", hiddenByOwner: true }),
    item({ id: "imported", for: "Chioma", addedBy: "" }),
    item({ id: "mums", for: "Mum", addedBy: "Emeka" })
  ]);
  assert.deepStrictEqual(ids(L.shownItems("Chioma")), ["imported", "wish"]);
  S.me = "Emeka";
  assert.deepStrictEqual(ids(L.shownItems("Chioma")), ["imported", "removed", "surprise", "wish"]);
  assert.ok(L.isSurprise(S.items[1]) && !L.isSurprise(S.items[0]) && !L.isSurprise(S.items[4]));
});

test("a surprise can't be opened, searched for or exported by the person it's for, until it's given", () => {
  const surprise = item({ id: "s", for: "Chioma", addedBy: "Dube", title: "Weekend bag", status: "bought", paidBy: "Dube", price: 110 });
  setup("Chioma", [surprise, item({ id: "w", for: "Chioma", title: "Bag charm" })]);
  assert.strictEqual(L.visibleToMe(surprise), false);
  assert.deepStrictEqual(ids(L.searchItems("bag")), ["w"]);
  assert.strictEqual(L.exportable(surprise), false);
  surprise.given = true;
  assert.strictEqual(L.visibleToMe(surprise), true);
  assert.deepStrictEqual(ids(L.searchItems("bag")), ["s", "w"]);
  assert.strictEqual(L.exportable(surprise), true);
  S.me = "Emeka"; surprise.given = false;
  assert.strictEqual(L.visibleToMe(surprise), true);
});

test("your own wish hides its progress from you, even once someone has bought it", () => {
  const wish = item({ id: "w", for: "Chioma", status: "bought", paidBy: "Emeka", price: 50 });
  setup("Chioma", [wish]);
  assert.strictEqual(L.progressHidden(wish), true);
  assert.strictEqual(L.exportable(wish), false, "a bought wish would reveal the purchase");
  wish.given = true;
  assert.strictEqual(L.progressHidden(wish), false);
  S.me = "Dube"; wish.given = false;
  assert.strictEqual(L.progressHidden(wish), false);
});

test("you can edit your own wishes, surprises and parents' ideas, but not someone else's wish", () => {
  setup("Emeka");
  assert.strictEqual(L.canEdit(item({ for: "Emeka" })), true);
  assert.strictEqual(L.canEdit(item({ for: "Chioma" })), false, "Chioma's own wish");
  assert.strictEqual(L.canEdit(item({ for: "Chioma", addedBy: "Dube" })), true, "a surprise the siblings share");
  assert.strictEqual(L.canEdit(item({ for: "Mum", addedBy: "Dube" })), true);
  S.readonly = true;
  assert.strictEqual(L.canEdit(item({ for: "Emeka" })), false);
});

test("a joint present shows on both parents' lists and counts half to each budget", () => {
  const joint = item({ id: "j", for: "Parents", addedBy: "Dube", status: "bought", price: 100, paidBy: "Dube" });
  setup("Emeka", [joint]);
  assert.deepStrictEqual(ids(L.shownItems("Mum")), ["j"]);
  assert.deepStrictEqual(ids(L.shownItems("Dad")), ["j"]);
  assert.strictEqual(L.spendFor("Mum").bought, 50);
  assert.strictEqual(L.spendFor("Dad").bought, 50);
  assert.deepStrictEqual(L.cfg().splits.Parents, { Emeka: 37.5, Dube: 37.5, Chioma: 25 }, "the joint split is the average of Mum's and Dad's");
});

test("who owes whom: costs split by the agreed shares, settled in the fewest payments", () => {
  setup("Emeka", [
    item({ for: "Mum", status: "bought", price: 100, paidBy: "Emeka" }),   /* Dube owes 35, Chioma 30 */
    item({ for: "Dad", status: "bought", price: 50, paidBy: "Dube" }),     /* Emeka owes 20, Chioma 10 */
    item({ for: "Dad", status: "claimed", price: 999, claimedBy: "Dube" }) /* not bought: no money moves */
  ]);
  let g = L.ledger();
  assert.deepStrictEqual(Object.fromEntries(Object.entries(g.net).map(([k, v]) => [k, Math.round(v * 100) / 100])), { Emeka: 45, Dube: -5, Chioma: -40, Toby: 0, Oluchi: 0 });
  assert.deepStrictEqual(g.transfers.map(t => [t.from, t.to, Math.round(t.amt * 100) / 100]), [["Chioma", "Emeka", 40], ["Dube", "Emeka", 5]]);
  assert.strictEqual(Math.round(Object.values(g.net).reduce((a, b) => a + b, 0) * 100), 0, "debts and credits cancel out");
  S.payments = [{ year: 2026, from: "Chioma", to: "Emeka", amount: 40 }, { year: 2026, from: "Dube", to: "Emeka", amount: 5 }, { year: 2025, from: "Dube", to: "Emeka", amount: 500 }];
  g = L.ledger();
  assert.deepStrictEqual(g.transfers, [], "everyone is square once the payments are recorded; other years don't count");
});

test("budget carry-over: underspend carries in full, overspend comes off, capped at £50", t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-03-01T12:00:00") });
  const spend = (who, price) => item({ for: who, year: 2026, status: "bought", price, paidBy: "Emeka" });
  setup("Emeka", [spend("Mum", 120), spend("Dad", 160), spend("Dube", 500)], { year: 2027 });
  assert.deepStrictEqual(L.budgetInfo("Mum"), { base: 150, carry: 30, pending: 0, total: 180 });
  assert.deepStrictEqual(L.budgetInfo("Dad"), { base: 150, carry: -10, pending: 0, total: 140 });
  assert.deepStrictEqual(L.budgetInfo("Dube"), { base: 330, carry: -50, pending: 0, total: 280 }, "an overspend takes £50 off at most");
  assert.strictEqual(L.overState(155, 150), "slight");
  assert.strictEqual(L.overState(170, 150), "over");
  assert.strictEqual(L.overState(150, 150), "");
});

test("an underspend isn't added to next year's budget until that year starts", t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-01T12:00:00") });
  setup("Emeka", [item({ for: "Mum", status: "bought", price: 120, paidBy: "Emeka" })], { year: 2027 });
  assert.deepStrictEqual(L.budgetInfo("Mum"), { base: 150, carry: 0, pending: 30, total: 150 });
});

test("top-3 voting: 3, 2 and 1 points; a tie has no top pick; bought gifts drop out", () => {
  const list = ["a", "b", "c"].map(id => item({ id, for: "Dad", title: id }));
  setup("Emeka", list, { picks: [
    { id: "2026_Dad_Emeka", year: 2026, for: "Dad", voter: "Emeka", ids: ["a", "b"] },
    { id: "2026_Dad_Dube", year: 2026, for: "Dad", voter: "Dube", ids: ["b", "a"] }
  ] });
  assert.deepStrictEqual(L.pickScores("Dad").map(s => [s.id, s.pts]), [["a", 5], ["b", 5]]);
  assert.strictEqual(L.topPickId("Dad"), null, "5 points each with one first place each");
  S.picks.push({ id: "2026_Dad_Chioma", year: 2026, for: "Dad", voter: "Chioma", ids: ["b"] });
  assert.strictEqual(L.topPickId("Dad"), "b");
  list[1].status = "bought";
  assert.strictEqual(L.topPickId("Dad"), "a");
  assert.deepStrictEqual(L.myPicks("Dad"), ["a", "b"]);
});

test("a suggested change lists exactly what would be different", () => {
  setup("Chioma");
  const p = { id: "p1", status: "open", by: "Dube", fromYear: 2027, carry: false, approvals: { Dube: true },
    budgets: { Emeka: 330, Dube: 330, Chioma: 330, Mum: 175, Dad: 150 },
    splits: Object.assign({}, CONFIG.history[0].splits, { Dad: { Emeka: 45, Dube: 45, Chioma: 10 } }) };
  S.proposals = [p];
  assert.deepStrictEqual(L.proposalDiff(p), [
    { kind: "budget", who: "Mum", from: 150, to: 175 },
    { kind: "split", who: "Dad", from: [["Emeka", 40], ["Dube", 40], ["Chioma", 20]], to: [["Emeka", 45], ["Dube", 45], ["Chioma", 10]] },
    { kind: "carry", from: true, to: false }
  ]);
  assert.strictEqual(L.needsMyOk(L.openProposal()), true);
  assert.strictEqual(L.inbox()[0].href, "#/money/rules");
  S.me = "Dube";
  assert.strictEqual(L.needsMyOk(L.openProposal()), false);
});

test("the home page to-do list: birthdays coming up, gifts to rate, and nothing about your own surprises", t => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-29T10:00:00") });
  setup("Chioma", [
    item({ id: "r", for: "Chioma", addedBy: "Dube", year: 2025, status: "bought", paidBy: "Dube", price: 10, given: true }),
    item({ id: "s", for: "Chioma", addedBy: "Dube", status: "claimed", claimedBy: "Dube" })
  ], { prefs: { Chioma: { birthday: "12-12", profileDone: true }, Dube: { birthday: "04-03" } } });
  const mine = L.inbox();
  assert.deepStrictEqual(mine.map(x => x.k.split("-")[0]), ["rate", "bd"]);
  assert.strictEqual(mine[1].body, "Make sure your wish list is up to date.", "no count of what's been claimed for you");
  S.me = "Emeka";
  assert.match(L.inbox().find(x => x.k.startsWith("bd")).body, /1 gift claimed so far/);
});

test("duplicates are spotted by their significant words", () => {
  assert.ok(L.similar("Brass desk lamp", "Desk lamp, brass finish"));
  assert.ok(!L.similar("Wool jumper", "Silk scarf"));
});

test("a share saved twice by mistake still counts once", () => {
  setup("Dube", [item({ id: "tree", for: "Emeka", status: "bought", price: 36, paidBy: "Dube" })]);
  const amt = Math.round(L.sharesOf(S.items[0]).find(s => s.p === "Chioma").amt * 100) / 100;
  S.payments = [1, 2, 3].map(n => ({ id: "p" + n, year: 2026, from: "Chioma", to: "Dube", amount: amt, itemId: "tree", createdAt: "2026-12-16T14:1" + n }));
  assert.ok(L.pairOf("Dube", "Chioma").amt < 0.005, "duplicates don't make anyone owe anything");
  assert.strictEqual(L.sharePayments(S.items[0], "Chioma").length, 3);
});

test("new comments: a dot for the others, never for the person the gift is for", () => {
  const gift = item({ id: "g", for: "Emeka", addedBy: "Dube", title: "Charger", status: "idea" });
  const wish = item({ id: "w", for: "Emeka", title: "Hoodie" });
  setup("Dube", [gift, wish], { seen: { since: "2026-12-01", items: {} },
    comments: [{ id: "c1", itemId: "g", for: "Emeka", by: "Chioma", text: "Good shout", at: "2026-12-16T10:00" }, { id: "c2", itemId: "g", for: "Emeka", by: "Dube", text: "Mine", at: "2026-12-16T11:00" }, { id: "c0", itemId: "w", by: "Chioma", text: "old", at: "2026-11-01" }] });
  assert.strictEqual(L.unreadComments(gift), 1, "Chioma's comment is new to Dube; his own isn't");
  assert.strictEqual(L.unreadComments(wish), 0, "comments from before Dube started using this aren't new");
  assert.deepStrictEqual(L.notifications().map(n => n.kind + ":" + n.unread), ["comment:true", "comment:false"]);
  S.seen.items.g = "2026-12-16T12:00";
  assert.strictEqual(L.unreadComments(gift), 0, "opening the gift clears it");
  S.me = "Emeka"; S.seen = { since: "2026-01-01", items: {} };
  assert.strictEqual(L.unreadComments(gift), 0, "Emeka can't see the surprise or its chat");
  assert.strictEqual(L.unreadComments(wish), 0, "nor the chat about his own wish");
  assert.strictEqual(L.notifications().length, 0, "nothing about his gifts leaks into his notifications");
  gift.status = "bought"; gift.paidBy = "Dube"; gift.price = 30; gift.given = true; gift.givenAt = "2026-12-25T09:00";
  assert.deepStrictEqual(L.notifications().map(n => n.kind), ["given"], "once given, he's told, but still can't read the chat");
});

test("notifications show payments someone else recorded for you, and thank-yous", () => {
  setup("Dube", [item({ id: "t", for: "Mum", status: "bought", paidBy: "Dube", price: 50, thanks: { by: "Chioma", text: "She loved it", at: "2026-12-26" } })], { seen: { since: "2026-12-01", notesAt: "2026-12-20", items: {} },
    payments: [{ id: "a", year: 2026, from: "Chioma", to: "Dube", amount: 15, by: "Chioma", createdAt: "2026-12-21" }, { id: "b", year: 2026, from: "Dube", to: "Emeka", amount: 5, by: "Dube", createdAt: "2026-12-22" }, { id: "c", year: 2026, from: "Emeka", to: "Chioma", amount: 9, by: "Emeka", createdAt: "2026-12-23" }, { id: "d", year: 2026, from: "Emeka", to: "Dube", amount: 9, by: "Emeka", createdAt: "2026-12-19" }] });
  assert.deepStrictEqual(L.notifications().map(n => `${n.kind}:${n.unread}`), ["thanks:true", "payment:true", "payment:false"], "own payments and others' between themselves are left out; older than the last look isn't new");
  assert.strictEqual(L.unreadCount(), 2);
});

test("carry-over stays as last agreed, in every year, until someone changes it", () => {
  const b = { Emeka: 330, Dube: 330, Chioma: 330, Mum: 150, Dad: 150 }, sp = CONFIG.history[0].splits;
  setup("Dube", [], { config: { history: [
    { fromYear: 0, carry: false, budgets: b, splits: sp, agreedAt: "2026-11-01" },
    { fromYear: 2027, carry: false, budgets: Object.assign({}, b, { Mum: 200 }), splits: sp, agreedAt: "2026-11-20" },
    { fromYear: 2026, carry: true, budgets: b, splits: sp, agreedAt: "2026-12-10" } ] } });
  [2025, 2026, 2027, 2030].forEach(y => assert.strictEqual(L.cfgFor(y).carry, true, `on in ${y}`));
  assert.strictEqual(L.cfgFor(2027).budgets.Mum, 200, "budgets still follow their own years");
  S.config.history.push({ fromYear: 2028, carry: false, budgets: b, splits: sp, agreedAt: "2027-01-05" });
  assert.strictEqual(L.cfgFor(2026).carry, false, "turning it off is also a standing change");
});

test("Toby and Oluchi never see Victor and Theresa, even if their data slips through", async () => {
  const { PLAN_2027, label } = await import(path.join(web, "state.js"));
  const gifts = [item({ id: "kettle", for: "Mum", addedBy: "Dube", price: 40 }), item({ id: "joint", for: "Parents", addedBy: "Dube", status: "bought", paidBy: "Dube", price: 100 }),
    item({ id: "tie", for: "Dad", addedBy: "Emeka" }), item({ id: "watch", for: "Toby", addedBy: "Dube" }), item({ id: "bag", for: "Dube", addedBy: "Dube" })];
  setup("Toby", gifts, { prefs: { Mum: { birthday: "01-05" }, Dad: { birthday: "01-06" } },
    comments: [{ id: "c", itemId: "kettle", for: "Mum", by: "Chioma", text: "Good one", at: "2099-01-01" }], seen: { since: "2000-01-01", items: {} } });
  assert.deepStrictEqual(L.myRecips(), ["Emeka", "Dube", "Chioma", "Toby", "Oluchi"]);
  assert.deepStrictEqual(ids(L.listItems()), ["bag", "watch"], "the parents' gifts are gone");
  assert.deepStrictEqual(ids(L.shownItems("Toby")), [], "and his own surprise stays hidden");
  ["kettle", "joint", "tie"].forEach(id => assert.ok(!L.visibleToMe(S.items.find(i => i.id === id)), id));
  assert.deepStrictEqual(L.searchItems("ket"), []);
  assert.strictEqual(L.notifications().length, 0, "no news about the parents' gifts");
  assert.ok(!L.inbox().some(x => /Theresa|Victor/.test(x.title || "")), "no birthday nudges for them");
  assert.ok(!L.canEditProfile("Mum") && L.canEditProfile("Toby"));
  assert.ok(!L.xmasProgress().others.some(r => r === "Mum" || r === "Dad"));
  assert.deepStrictEqual(L.votersFor("Mum"), ["Emeka", "Dube", "Chioma"]);
  assert.deepStrictEqual(L.payersFor("Dad"), ["Emeka", "Dube", "Chioma"]);
  S.me = "Dube";
  assert.ok(L.visibleToMe(S.items[0]) && L.canEditProfile("Mum"), "the three of you still see and edit them");
  assert.strictEqual(label("Mum"), "Theresa"); assert.strictEqual(label("Parents"), "Victor & Theresa");
  /* a proposal changing Theresa's budget: Toby is told nothing about it */
  S.me = "Toby";
  const pr = { fromYear: 2026, budgets: Object.assign({}, CONFIG.history[0].budgets, { Mum: 200 }), splits: CONFIG.history[0].splits, carry: true };
  assert.deepStrictEqual(L.proposalDiff(pr).filter(d => d.who === "Mum"), []);
  S.me = "Dube"; assert.strictEqual(L.proposalDiff(pr).filter(d => d.who === "Mum").length, 1);
});

test("the agreed 2027 plan: every present adds up to 100% and the year comes out as agreed", async () => {
  const { PLAN_2027 } = await import(path.join(web, "state.js"));
  Object.entries(PLAN_2027.splits).forEach(([r, sp]) => assert.strictEqual(Object.values(sp).reduce((a, b) => a + b, 0), 100, r));
  const pays = {}; ["Emeka", "Dube", "Chioma", "Toby", "Oluchi"].forEach(p => { pays[p] = 0; });
  Object.entries(PLAN_2027.splits).forEach(([r, sp]) => Object.entries(sp).forEach(([p, v]) => { pays[p] += PLAN_2027.budgets[r] * v / 100; }));
  assert.deepStrictEqual(pays, { Emeka: 625, Dube: 625, Chioma: 350, Toby: 490, Oluchi: 410 });
  /* the ranking holds on every present: Dube and Emeka, then Toby, then Oluchi, then Chioma */
  const rank = ["Dube", "Emeka", "Toby", "Oluchi", "Chioma"];
  Object.values(PLAN_2027.splits).forEach(sp => { const order = rank.filter(p => p in sp); for (let k = 1; k < order.length; k++) assert.ok(sp[order[k - 1]] >= sp[order[k]], JSON.stringify(sp)); assert.ok(sp.Toby === undefined || ((sp.Dube || 99) > sp.Toby && (sp.Emeka || 99) > sp.Toby), "Toby never matches Dube or Emeka"); });
});
