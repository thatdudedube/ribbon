/* What a member can see and do through a key: the Chrome extension and the Claude connector both go through here.
   The app keeps surprises secret in the browser; a key has to keep them secret on the server, so every read is
   filtered for the key's owner (the "viewer"). Pure functions, no Firebase, so they can be unit tested.
   The visibility and budget rules mirror web/js/logic.js; tests/access.test.js checks the two agree. */
const { PEOPLE, RECIPS, CIRCLE, NAMES, canSeeFor, isParentGift, daysUntil } = require("./lib");

const TARGETS = RECIPS.concat(["Parents"]);
const isSibling = r => PEOPLE.includes(r);
const label = r => NAMES[r] || r;
/* Victor and Theresa are stored as Mum and Dad; either name finds them. */
function resolve(raw, viewer) {
  const s = String(raw || "").trim().toLowerCase(); if (!s) return "";
  if (s === "me") return viewer || "";
  if (/^((mum|theresa)\s*(&|and)\s*(dad|victor)|(victor|dad)\s*(&|and)\s*(theresa|mum)|both parents|parents)$/.test(s)) return "Parents";
  return TARGETS.find(r => r.toLowerCase() === s || String(NAMES[r] || "").toLowerCase() === s) || "";
}
/* Toby and Oluchi never see anything about Victor and Theresa: the data is cut before any rule runs. */
const targetsFor = viewer => TARGETS.filter(r => canSeeFor(viewer, r));
const recipsFor = viewer => RECIPS.filter(r => canSeeFor(viewer, r));
function forViewer(viewer, world) {
  const prefs = {}; Object.entries((world && world.prefs) || {}).forEach(([k, v]) => { if (canSeeFor(viewer, k)) prefs[k] = v; });
  return Object.assign({}, world, { items: ((world && world.items) || []).filter(i => canSeeFor(viewer, i.for)), prefs });
}
function needVisible(viewer, r) { if (!canSeeFor(viewer, r)) throw new Error(`Unknown person. Use one of: ${recipsFor(viewer).map(label).join(", ")}.`); }
const isGiven = i => i.status === "bought" && !!i.given;
/* On your own list you only see ideas you added yourself (or imported ones), never others' suggestions or ones you removed. */
const visibleOnOwn = i => !i.hiddenByOwner && (!i.addedBy || i.addedBy === i.for);
const isMine = (viewer, i) => viewer === i.for && isSibling(i.for);
function canSee(viewer, i) { if (!canSeeFor(viewer, i.for)) return false; return !isMine(viewer, i) || visibleOnOwn(i) || isGiven(i); }
const progressHidden = (viewer, i) => isMine(viewer, i) && !isGiven(i);
const isFor = (i, r) => i.for === r || (i.for === "Parents" && (r === "Mum" || r === "Dad"));
const inList = (i, year) => Number(i.year) === year || (i.status !== "bought" && Number(i.year) < year);
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

/* One gift as the viewer is allowed to know it. Their own wishes come back without any progress. */
function describe(viewer, i) {
  const out = { id: i.id, for: label(i.for), title: i.title, price_gbp: i.price == null || i.price === "" ? null : Number(i.price), link: i.link || "", image: i.image || "", note: i.note || "", most_wanted: !!i.mostWanted, year: Number(i.year) };
  if (progressHidden(viewer, i)) return Object.assign(out, { list: "your wish list" });
  out.list = isSibling(i.for) ? (visibleOnOwn(i) ? "wish list" : "surprise") : "list";
  out.status = isGiven(i) ? "given" : i.status || "idea";
  out.suggested_by = i.addedBy && i.addedBy !== i.for ? i.addedBy : "";
  if (i.status === "claimed") out.claimed_by = i.claimedBy || "";
  if (i.status === "bought") out.bought_by = i.paidBy || i.claimedBy || "";
  if (i.rating && i.rating.stars) out.rating = { stars: Number(i.rating.stars), tags: i.rating.tags || [], comment: i.rating.comment || "" };
  return out;
}
/* This year's list for one person, as the viewer may see it. */
function giftsFor(viewer, items, person, year) {
  return items.filter(i => isFor(i, person) && inList(i, year) && canSee(viewer, i) && !(isMine(viewer, i) && isGiven(i))).map(i => describe(viewer, i));
}
/* What they've been given before, and how it went down. For yourself, only what has been handed over. */
function pastGiftsFor(viewer, items, person) {
  return items.filter(i => i.for === person && i.status === "bought" && (!isMine(viewer, i) || isGiven(i)))
    .sort((a, b) => Number(b.year) - Number(a.year)).map(i => describe(viewer, i));
}
function search(viewer, items, query) {
  const q = String(query || "").trim().toLowerCase(); if (q.length < 2) return [];
  return items.filter(i => canSeeFor(viewer, i.for) && canSee(viewer, i) && [i.title, i.note, i.link].join(" ").toLowerCase().includes(q)).slice(0, 40).map(i => describe(viewer, i));
}

/* ---------- budgets (settings are a history of entries, each applying from a year onwards) ---------- */
function cfgFor(config, y) {
  const c = config || {};
  const h = Array.isArray(c.history) && c.history.length ? c.history.slice().sort((a, b) => Number(a.fromYear) - Number(b.fromYear)) : [{ fromYear: 0, budgets: c.budgets || {}, splits: c.splits || {}, carry: !!c.carry }];
  let best = h[0]; h.forEach(e => { if (Number(e.fromYear) <= y) best = e; });
  return best;
}
const shareOf = (i, r) => i.for === r ? 1 : (i.for === "Parents" && (r === "Mum" || r === "Dad")) ? 0.5 : 0;
const spentIn = (items, r, y) => items.filter(i => shareOf(i, r) && i.status === "bought" && Number(i.year) === y).reduce((a, i) => a + (Number(i.price) || 0) * shareOf(i, r), 0);
function budgetFor(config, items, r, y, today, depth = 0) {
  const c = cfgFor(config, y), base = Number((c.budgets || {})[r]) || 0; let carry = 0;
  if (c.carry && y > 2026 && depth < 30) {
    const diff = round2(budgetFor(config, items, r, y - 1, today, depth + 1) - spentIn(items, r, y - 1));
    if (diff < 0) carry = Math.max(diff, -50); else if (today.y >= y) carry = diff;
  }
  return round2(base + carry);
}

/* ---------- people ---------- */
function profile(prefs, person) {
  const p = (prefs || {})[person] || {}; const out = {};
  if (p.sizes && Object.keys(p.sizes).length) out.sizes = p.sizes;
  if (p.favs && Object.keys(p.favs).length) out.likes = p.favs;
  if (p.dislikes) out.not_keen_on = p.dislikes;
  if (p.text) out.notes = p.text;
  return out;
}
function birthday(prefs, person, today) {
  const b = ((prefs || {})[person] || {}).birthday; if (!/^\d{2}-\d{2}$/.test(b || "")) return null;
  const [mm, dd] = b.split("-").map(Number); return { month: mm, day: dd, days_away: daysUntil(mm, dd, today) };
}
function people(viewer, world, today) {
  world = forViewer(viewer, world);
  return recipsFor(viewer).map(r => ({ name: r, display_name: label(r), relation: r === viewer ? "you" : isSibling(r) ? "sibling" : "parent", birthday: birthday(world.prefs, r, today), ideas_on_list: giftsFor(viewer, world.items, r, today.y).filter(g => g.status !== "bought" && g.status !== "given").length }));
}
/* Everything needed to choose a present for one person. */
function brief(viewer, world, person, today) {
  needVisible(viewer, person); world = forViewer(viewer, world);
  const year = today.y, total = budgetFor(world.config, world.items, person, year, today), spent = round2(spentIn(world.items, person, year)), mine = person === viewer;
  return {
    person, relation: mine ? "you" : isSibling(person) ? "sibling" : "parent", year,
    birthday: birthday(world.prefs, person, today), days_to_christmas: daysUntil(12, 25, today),
    profile: profile(world.prefs, person),
    /* For yourself the spend would give away what has been bought, so only the allowance is shown. */
    budget_gbp: mine ? { allowance: total } : { total, spent, left: round2(total - spent) },
    gifts: giftsFor(viewer, world.items, person, year),
    past_gifts: pastGiftsFor(viewer, world.items, person).filter(g => g.year < year || g.status === "given"),
    note: mine ? "This is your own wish list. What the others are planning for you is hidden, here as in the app."
      : isSibling(person) ? `"wish list" items are what ${person} asked for; "surprise" items are ideas ${person} cannot see. New ideas you add are saved as surprises.` : `Everyone except ${person} can see and add to this list.`
  };
}

/* ---------- adding an idea ---------- */
function httpUrl(u) { try { const x = new URL(String(u || "").trim()); return x.protocol === "https:" || x.protocol === "http:" ? x.href.slice(0, 2000) : ""; } catch (e) { return ""; } }
function clean(s, max) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, max); }
/* Validates what a key sent and returns the item to store, or throws an Error with a message fit to show. */
function newItem(viewer, input, now = new Date()) {
  const o = input || {}, raw = clean(o.for || o.person, 20).toLowerCase();
  const target = resolve(raw, viewer);
  if (!target || !canSeeFor(viewer, target)) throw new Error(`Who is it for? Use one of: ${targetsFor(viewer).map(label).join(", ")}.`);
  const title = clean(o.title, 200); if (!title) throw new Error("Give the idea a name.");
  const link = o.link ? httpUrl(o.link) : ""; if (o.link && !link) throw new Error("That link doesn't look right. It should start with https://");
  const n = o.price_gbp === undefined ? o.price : o.price_gbp, price = n === undefined || n === null || n === "" ? null : round2(n);
  if (price !== null && !(price > 0 && price < 100000)) throw new Error("The price should be a number of pounds, like 34.99.");
  const stamp = now.toISOString();
  return { for: target, title, link, price, note: clean(o.note, 200), image: o.image || o.image_url ? httpUrl(o.image || o.image_url) : "", mostWanted: target === viewer && !!(o.most_wanted || o.mostWanted),
    year: Number(o.year) || undefined, status: "idea", claimedBy: "", paidBy: "", addedBy: viewer, via: clean(o.via, 20) || "key", createdAt: stamp, updatedAt: stamp };
}
function whereItWent(viewer, item) {
  if (item.for === viewer) return "your own wish list, where everyone can see it";
  return isSibling(item.for) ? `the surprises for ${item.for}, hidden from ${item.for}` : `${label(item.for)}'s list`;
}
/* An idea much like one already there is probably a duplicate. */
function words(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w.length > 2 && !["the", "and", "for", "with", "one", "new", "set"].includes(w)); }
function similar(a, b) { const A = new Set(words(a)), B = new Set(words(b)); if (!A.size || !B.size) return false; let n = 0; A.forEach(w => { if (B.has(w)) n++; }); return n / Math.min(A.size, B.size) >= 0.6; }
function duplicateOf(viewer, items, item, year) {
  return items.find(i => i.for === item.for && inList(i, year) && canSee(viewer, i) && (similar(i.title, item.title) || (item.link && i.link === item.link))) || null;
}


/* ---------- what's coming up, for a daily brief ---------- */
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
function nextDate(mm, dd, t) { const n = daysUntil(mm, dd, t); const x = new Date(Date.UTC(t.y, t.m - 1, t.d) + n * 864e5); return { days_away: n, date: iso(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()), year: x.getUTCFullYear() }; }
/* Where the viewer stands on a present for one person and one occasion. */
function standing(viewer, world, today, person, occasion, year) {
  const mineTo = i => (i.claimedBy === viewer || i.paidBy === viewer);
  const forThem = world.items.filter(i => isFor(i, person) && canSee(viewer, i));
  const bought = forThem.filter(i => i.status === "bought" && Number(i.year) === year && (i.occasion || "christmas") === occasion);
  const claimed = forThem.filter(i => i.status === "claimed" && inList(i, today.y));
  const yours = bought.filter(mineTo).map(i => ({ id: i.id, title: i.title, state: isGiven(i) ? "given" : "bought" + (i.stage ? " · " + i.stage : "") }))
    .concat(claimed.filter(mineTo).map(i => ({ id: i.id, title: i.title, state: "claimed (not bought yet)" })));
  const ideas = giftsFor(viewer, world.items, person, today.y).filter(g => g.status === "idea" || g.status === undefined)
    .sort((a, b) => Number(b.most_wanted) - Number(a.most_wanted)).slice(0, 4).map(g => ({ id: g.id, title: g.title, price_gbp: g.price_gbp, list: g.list, most_wanted: g.most_wanted }));
  const others = bought.filter(i => !mineTo(i)).length + claimed.filter(i => !mineTo(i)).length;
  const total = budgetFor(world.config, world.items, person, today.y, today), spent = round2(spentIn(world.items, person, today.y));
  return { yours, others_sorting: others, ideas_to_pick_from: ideas, budget_left_gbp: round2(total - spent) };
}
function upcoming(viewer, world, today, days = 60) {
  world = forViewer(viewer, world);
  days = Math.max(1, Math.min(366, Number(days) || 60)); const out = [];
  for (const r of recipsFor(viewer)) {
    const b = ((world.prefs || {})[r] || {}).birthday; if (!/^\d{2}-\d{2}$/.test(b || "")) continue;
    const [mm, dd] = b.split("-").map(Number), n = nextDate(mm, dd, today); if (n.days_away > days) continue;
    const e = { occasion: "birthday", person: r, relation: r === viewer ? "you" : isSibling(r) ? "sibling" : "parent", date: n.date, days_away: n.days_away };
    if (r === viewer) e.note = "Your own birthday. What the others are planning is hidden.";
    else Object.assign(e, standing(viewer, world, today, r, "birthday", n.year));
    out.push(e);
  }
  const x = nextDate(12, 25, today);
  if (x.days_away <= days) out.push({ occasion: "christmas", date: x.date, days_away: x.days_away,
    people: recipsFor(viewer).filter(r => r !== viewer && r !== "Dad").map(r => r === "Mum"
      ? Object.assign({ person: label("Parents") }, standing(viewer, world, today, "Mum", "christmas", x.year))
      : Object.assign({ person: r }, standing(viewer, world, today, r, "christmas", x.year))) });
  const toGive = world.items.filter(i => i.status === "bought" && !i.given && (i.paidBy || i.claimedBy) === viewer).filter(i => {
    let mm = 12, dd = 25; if (i.occasion === "birthday") { const b = ((world.prefs || {})[i.for] || {}).birthday; if (!/^\d{2}-\d{2}$/.test(b || "")) return false; [mm, dd] = b.split("-").map(Number); }
    return Date.UTC(Number(i.year), mm - 1, dd) < Date.UTC(today.y, today.m - 1, today.d); }).map(i => ({ id: i.id, title: i.title, for: label(i.for) }));
  return { today: iso(today.y, today.m, today.d), within_days: days, occasions: out.sort((a, b) => a.days_away - b.days_away), to_mark_as_given: toGive };
}

/* ---------- changes made through a key: the same rules as the buttons in the app ---------- */
const STAGES = ["ordered", "arrived", "wrapped"];
const SIZE_KEYS = ["tops", "trousers", "shoes", "dress", "otherSizes"], FAV_KEYS = ["colours", "brands", "hobbies", "scents"];
function canEditItem(viewer, i) { if (i.for === viewer) return visibleOnOwn(i); return !isSibling(i.for) || !visibleOnOwn(i) || !i.addedBy; }
/* A gift by id, or by words in its title (optionally only for one person). */
function findGift(viewer, items, ref, person, today) {
  const q = clean(ref, 200); if (!q) throw new Error("Say which gift: its id from Ribbon, or words from its name.");
  const seen = items.filter(i => canSeeFor(viewer, i.for) && canSee(viewer, i));
  const byId = seen.find(i => i.id === q); if (byId) return byId;
  const who = person ? resolve(person, viewer) || null : null;
  const low = q.toLowerCase(); let hits = seen.filter(i => (!who || isFor(i, who)) && String(i.title || "").toLowerCase().includes(low));
  const current = hits.filter(i => inList(i, today.y) || (i.status === "bought" && Number(i.year) >= today.y - 1)); if (current.length) hits = current;
  if (!hits.length) throw new Error(`No gift matching "${q}"${who ? " for " + label(who) : ""}. Use get_gift_brief or search_gifts to find it.`);
  if (hits.length > 1) throw new Error(`More than one gift matches "${q}": ${hits.slice(0, 6).map(i => `"${i.title}" for ${label(i.for)} (id ${i.id})`).join(", ")}. Use the id.`);
  return hits[0];
}
function defaultOccasion(world, item, today) {
  const b = ((world.prefs || {})[item.for === "Parents" ? "Mum" : item.for] || {}).birthday;
  const x = nextDate(12, 25, today);
  if (/^\d{2}-\d{2}$/.test(b || "")) { const [mm, dd] = b.split("-").map(Number), n = nextDate(mm, dd, today); if (n.days_away < x.days_away) return { occasion: "birthday", year: n.year }; }
  return { occasion: "christmas", year: x.year };
}
/* Returns { kind: "update"|"delete"|"prefs", id?, person?, patch?, summary } or throws an Error fit to show. */
function planChange(viewer, world, today, action, a) {
  world = forViewer(viewer, world);
  a = a || {};
  if (action === "update_profile") {
    const r = resolve(a.person, viewer); if (!r || r === "Parents" || !canSeeFor(viewer, r)) throw new Error(`Whose profile? One of: ${recipsFor(viewer).map(label).join(", ")}.`);
    if (!(r === viewer || (isParentGift(r) && CIRCLE.includes(viewer)))) throw new Error(`Only ${label(r)} can change ${label(r)}'s own profile.`);
    const cur = (world.prefs || {})[r] || {}, patch = {};
    if (a.sizes && typeof a.sizes === "object") { patch.sizes = Object.assign({}, cur.sizes || {}); for (const k of SIZE_KEYS) if (a.sizes[k] != null) patch.sizes[k] = clean(a.sizes[k], 80); }
    if (a.likes && typeof a.likes === "object") { patch.favs = Object.assign({}, cur.favs || {}); for (const k of FAV_KEYS) if (a.likes[k] != null) patch.favs[k] = clean(a.likes[k], 200); }
    if (a.dislikes != null) patch.dislikes = clean(a.dislikes, 300);
    if (a.notes != null) patch.text = clean(a.notes, 600);
    if (a.birthday != null) { const b = clean(a.birthday, 5); if (b && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(b)) throw new Error("Birthday is MM-DD, e.g. 09-14."); patch.birthday = b; }
    if (!Object.keys(patch).length) throw new Error("Say what to change: sizes, likes, dislikes, notes or birthday.");
    return { kind: "prefs", person: r, patch, summary: `Updated ${r}'s profile: ${Object.keys(patch).map(k => k === "favs" ? "likes" : k === "text" ? "notes" : k).join(", ")}` };
  }
  const i = findGift(viewer, world.items, a.gift, a.person, today), name = `"${i.title}" for ${label(i.for)}`;
  const recipient = isMine(viewer, i);
  switch (action) {
    case "claim_gift":
      if (recipient) throw new Error("You can't claim a present on your own list.");
      if (i.status !== "idea") throw new Error(i.status === "claimed" ? (i.claimedBy === viewer ? "You've already claimed it." : `${i.claimedBy || "Someone"} is already getting it.`) : "It's already bought.");
      return { kind: "update", id: i.id, patch: { status: "claimed", claimedBy: viewer }, summary: `You're getting ${name}. Nobody else will buy it.` };
    case "unclaim_gift":
      if (i.status !== "claimed" || i.claimedBy !== viewer) throw new Error("Only a gift you've claimed (and not bought) can be unclaimed.");
      return { kind: "update", id: i.id, patch: { status: "idea", claimedBy: "", paidBy: "" }, summary: `${name} is back up for grabs.` };
    case "mark_bought": {
      if (recipient) throw new Error("You can't mark your own present as bought.");
      if (i.status === "bought") throw new Error("It's already marked as bought. Change the price or payer in the app.");
      if (i.status === "claimed" && i.claimedBy && i.claimedBy !== viewer && i.claimedBy !== a.paid_by) throw new Error(`${i.claimedBy} has claimed it. Only they can mark it bought.`);
      const price = round2(a.price_gbp != null ? a.price_gbp : i.price); if (!(price > 0 && price < 100000)) throw new Error("What did it cost? Give price_gbp.");
      const payer = a.paid_by ? PEOPLE.find(p => p.toLowerCase() === String(a.paid_by).toLowerCase()) : viewer; if (!payer || payer === i.for) throw new Error(`Who paid? One of: ${PEOPLE.filter(p => p !== i.for).join(", ")}.`);
      let occ = defaultOccasion(world, i, today);
      if (a.occasion) { const o = String(a.occasion).toLowerCase(); if (!["birthday", "christmas"].includes(o)) throw new Error("Occasion is birthday or christmas.");
        if (o === "christmas") occ = { occasion: "christmas", year: nextDate(12, 25, today).year };
        else { const b = ((world.prefs || {})[i.for === "Parents" ? "Mum" : i.for] || {}).birthday; if (!/^\d{2}-\d{2}$/.test(b || "")) throw new Error(`There's no birthday saved for ${label(i.for)}.`);
          const [mm, dd] = b.split("-").map(Number); occ = { occasion: "birthday", year: nextDate(mm, dd, today).year }; } }
      return { kind: "update", id: i.id, patch: { status: "bought", price, paidBy: payer, claimedBy: payer, occasion: occ.occasion, year: occ.year }, summary: `Bought ${name} for £${price.toFixed(2)} (${occ.occasion} ${occ.year}, paid by ${payer === viewer ? "you" : payer}).` };
    }
    case "set_gift_stage": {
      if (recipient || i.status !== "bought") throw new Error("Only a bought gift for someone else has a stage.");
      const st = String(a.stage || "").toLowerCase(); if (!STAGES.includes(st)) throw new Error("Stage is ordered, arrived or wrapped.");
      return { kind: "update", id: i.id, patch: { stage: st }, summary: `${name}: ${st}.` };
    }
    case "mark_given":
      if (recipient || i.status !== "bought") throw new Error("Only a bought gift for someone else can be marked as given.");
      if (i.given) throw new Error("It's already marked as given.");
      return { kind: "update", id: i.id, patch: { given: true, givenAt: new Date().toISOString() }, summary: `Marked ${name} as given.${isSibling(i.for) ? ` ${i.for} can now see and rate it.` : ""}` };
    case "update_gift_idea": {
      if (!canEditItem(viewer, i)) throw new Error("You can't edit that one: it's someone else's own wish.");
      const patch = {};
      if (a.title != null) { const t = clean(a.title, 200); if (!t) throw new Error("The new name is empty."); patch.title = t; }
      if (a.price_gbp != null) { const pr = round2(a.price_gbp); if (!(pr > 0 && pr < 100000)) throw new Error("The price should be a number of pounds.");
        if (recipient) throw new Error("Change the price of your own wishes in the app.");   /* same answer whatever its status, so nothing is given away */
        if (i.status === "bought") throw new Error("Change a bought gift's price in the app."); patch.price = pr; }
      if (a.link != null) { const l = a.link ? httpUrl(a.link) : ""; if (a.link && !l) throw new Error("That link should start with https://"); patch.link = l; }
      if (a.image_url != null) patch.image = a.image_url ? httpUrl(a.image_url) : "";
      if (a.note != null) patch.note = clean(a.note, 200);
      if (a.most_wanted != null) { if (i.for !== viewer) throw new Error("Only your own wishes can be marked most wanted."); patch.mostWanted = !!a.most_wanted; }
      if (!Object.keys(patch).length) throw new Error("Say what to change: title, price_gbp, link, image_url, note or most_wanted.");
      return { kind: "update", id: i.id, patch, summary: `Updated ${name}: ${Object.keys(patch).join(", ")}.` };
    }
    case "remove_gift_idea": {
      if (!canEditItem(viewer, i)) throw new Error("You can't remove that one: it's someone else's own wish.");
      if (recipient) {   /* as in the app: if someone is already getting it, it's only hidden from you, and the answer is the same either way */
        return i.status !== "idea" ? { kind: "update", id: i.id, patch: { hiddenByOwner: true }, summary: `Removed "${i.title}" from your list.` } : { kind: "delete", id: i.id, summary: `Removed "${i.title}" from your list.` }; }
      if (i.status === "bought") throw new Error("It's been bought. Undo the purchase in the app first.");
      return { kind: "delete", id: i.id, summary: `Deleted ${name} for everyone.` };
    }
    case "rate_gift": {
      if (!(isGiven(i) && (isSibling(i.for) ? viewer === i.for : true))) throw new Error(isSibling(i.for) ? `Only ${i.for} can rate a present given to them, once it's marked as given.` : "Only a gift marked as given can be rated.");
      const stars = Math.round(Number(a.stars)); if (!(stars >= 1 && stars <= 5)) throw new Error("Stars are 1 to 5.");
      const tags = (Array.isArray(a.tags) ? a.tags : []).map(t => clean(t, 30)).filter(Boolean).slice(0, 6);
      return { kind: "update", id: i.id, patch: { rating: { stars, tags, comment: clean(a.comment, 300), by: viewer, at: new Date().toISOString() } }, summary: `Rated ${name} ${"★".repeat(stars)}.` };
    }
  }
  throw new Error("Unknown change.");
}

module.exports = { forViewer, targetsFor, recipsFor, resolve, needVisible, upcoming, planChange, findGift, canEditItem, TARGETS, label, canSee, describe, giftsFor, pastGiftsFor, search, cfgFor, budgetFor, people, brief, newItem, whereItWent, duplicateOf, visibleOnOwn, isGiven };
