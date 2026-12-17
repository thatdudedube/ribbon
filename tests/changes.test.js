/* What a key can change (functions/access.js planChange) and what's coming up (upcoming): the same rules as the app's buttons,
   and nothing that would give away a surprise to the person it's for. */
const test = require("node:test");
const assert = require("node:assert");
const A = require("../functions/access");

const today = { y: 2026, m: 12, d: 1 };
const item = o => Object.assign({ year: 2026, status: "idea", addedBy: o.for, price: 20, title: "Thing" }, o);
const world = () => ({
  items: [
    item({ id: "w1", for: "Chioma", title: "Film camera" }),                                                     // Chioma's own wish
    item({ id: "s1", for: "Chioma", title: "Leather weekend bag", addedBy: "Dube" }),                           // a surprise for Chioma
    item({ id: "p1", for: "Parents", title: "Afternoon tea voucher", addedBy: "Emeka", price: 60 }),
    item({ id: "d1", for: "Dube", title: "Running headphones" }),                                               // Dube's own wish…
    item({ id: "d2", for: "Dube", title: "Bike lights", status: "bought", paidBy: "Emeka", claimedBy: "Emeka", occasion: "christmas" }), // …one already bought for him
    item({ id: "g1", for: "Dube", title: "Socks", status: "bought", paidBy: "Emeka", given: true, year: 2025, occasion: "christmas" })
  ],
  prefs: { Chioma: { birthday: "12-12" }, Emeka: { birthday: "03-02" }, Mum: { birthday: "12-20" } },
  config: { budgets: { Chioma: 300, Mum: 200, Dad: 200, Emeka: 300 }, splits: {} }
});

test("get_upcoming: birthdays and Christmas in order, with where the user stands", () => {
  const u = A.upcoming("Dube", world(), today, 60);
  assert.deepEqual(u.occasions.map(o => o.occasion + ":" + (o.person || "")), ["birthday:Chioma", "birthday:Mum", "christmas:"]);
  const ch = u.occasions[0]; assert.equal(ch.days_away, 11); assert.equal(ch.date, "2026-12-12");
  assert.deepEqual(ch.yours, []); assert.ok(ch.ideas_to_pick_from.some(g => g.title === "Film camera")); assert.equal(ch.budget_left_gbp, 300);
  assert.ok(!u.occasions.find(o => o.occasion === "christmas").people.some(p => p.person === "Dube"), "own Christmas list isn't in the brief");
  assert.equal(A.upcoming("Dube", world(), today, 5).occasions.length, 0);
});

test("claim, then buy: the same states as the app, and the occasion defaults to the sooner one", () => {
  const w = world();
  const c = A.planChange("Dube", w, today, "claim_gift", { gift: "film camera" }); assert.deepEqual(c.patch, { status: "claimed", claimedBy: "Dube" });
  Object.assign(w.items[0], c.patch);
  assert.throws(() => A.planChange("Emeka", w, today, "claim_gift", { gift: "w1" }), /Dube is already getting it/);
  const b = A.planChange("Dube", w, today, "mark_bought", { gift: "w1", price_gbp: 89.99 });
  assert.equal(b.patch.status, "bought"); assert.equal(b.patch.price, 89.99); assert.equal(b.patch.occasion, "birthday"); assert.equal(b.patch.year, 2026);
  assert.equal(A.planChange("Dube", w, today, "mark_bought", { gift: "w1", occasion: "christmas" }).patch.occasion, "christmas");
  Object.assign(w.items[0], b.patch);
  assert.equal(A.planChange("Dube", w, today, "set_gift_stage", { gift: "w1", stage: "wrapped" }).patch.stage, "wrapped");
  assert.equal(A.planChange("Dube", w, today, "mark_given", { gift: "w1" }).patch.given, true);
});

test("a key never gives away what's planned for its owner", () => {
  const w = world();
  // Dube's own wish d2 has been bought by Emeka. Every answer must be the same as for d1, which nobody has touched.
  for (const [action, args] of [["claim_gift", {}], ["mark_bought", { price_gbp: 10 }], ["set_gift_stage", { stage: "ordered" }], ["mark_given", {}], ["update_gift_idea", { price_gbp: 5 }], ["rate_gift", { stars: 5 }]]) {
    let a, b; try { A.planChange("Dube", w, today, action, Object.assign({ gift: "d1" }, args)); } catch (e) { a = e.message; }
    try { A.planChange("Dube", w, today, action, Object.assign({ gift: "d2" }, args)); } catch (e) { b = e.message; }
    assert.ok(a && b, action + " should refuse on your own wishes");
    assert.equal(a.replace("Running headphones", "X"), b.replace("Bike lights", "X"), action + " answers differently once bought: " + b);
  }
  const r1 = A.planChange("Dube", w, today, "remove_gift_idea", { gift: "d1" }), r2 = A.planChange("Dube", w, today, "remove_gift_idea", { gift: "d2" });
  assert.equal(r1.summary.replace("Running headphones", "X"), r2.summary.replace("Bike lights", "X"));
  assert.equal(r2.kind, "update", "a wish someone is already getting is only hidden, never deleted"); assert.deepEqual(r2.patch, { hiddenByOwner: true });
  assert.throws(() => A.planChange("Chioma", w, today, "update_gift_idea", { gift: "weekend bag", note: "x" }), /No gift matching/, "surprises stay invisible to their recipient");
  assert.equal(A.planChange("Dube", w, today, "rate_gift", { gift: "socks", stars: 4, tags: ["useful"] }).patch.rating.stars, 4);
  assert.throws(() => A.planChange("Emeka", w, today, "rate_gift", { gift: "socks", stars: 1 }), /Only Dube/);
});

test("profiles and edits follow the app's permissions", () => {
  const w = world();
  assert.deepEqual(A.planChange("Dube", w, today, "update_profile", { person: "Mum", likes: { scents: "Jo Malone" }, birthday: "12-20" }).patch, { favs: { scents: "Jo Malone" }, birthday: "12-20" });
  assert.throws(() => A.planChange("Dube", w, today, "update_profile", { person: "Chioma", dislikes: "x" }), /Only Chioma/);
  assert.throws(() => A.planChange("Dube", w, today, "update_gift_idea", { gift: "film camera", note: "x" }), /someone else's own wish/);
  assert.equal(A.planChange("Dube", w, today, "update_gift_idea", { gift: "afternoon tea", price_gbp: 55 }).patch.price, 55);
  assert.throws(() => A.planChange("Dube", w, today, "claim_gift", { gift: "t" }), /More than one|No gift/);
});
