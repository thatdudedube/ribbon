/* The rules of Ribbon: who can see what, how budgets and splits work, who owes whom, birthdays and voting.
   Pure functions over the shared state (no DOM), covered by tests/logic.test.js. */
import { S, PEOPLE, CIRCLE, PARENTS, RECIPS, BUDGETED, DEFAULT_CONFIG, APP_START, OVERSPEND_CAP, MONTHS, byId, todayDate, label, canSeeFor, recipsFor } from "./state.js";

/* ---------- settings: a history of entries, each applying from a year onwards ---------- */
export function cfgHistory() {
  const c = S.config || {};
  if (Array.isArray(c.history) && c.history.length) return c.history.slice().sort((a, b) => Number(a.fromYear) - Number(b.fromYear));
  return [{ fromYear: 0, budgets: c.budgets || DEFAULT_CONFIG.budgets, splits: c.splits || DEFAULT_CONFIG.splits, carry: !!c.carry }];
}
/* Carry-over is one standing switch, not a per-year one: whatever was agreed most recently applies to every
   year until someone changes it, so a budget change for another year can't quietly turn it off. */
export function standingCarry() {
  const h = cfgHistory().slice().sort((a, b) => String(a.agreedAt || "").localeCompare(String(b.agreedAt || "")) || Number(a.fromYear) - Number(b.fromYear));
  return !!(h.length && h[h.length - 1].carry);
}
export function cfgFor(y) {
  const h = cfgHistory(); let best = h[0]; h.forEach(e => { if (Number(e.fromYear) <= y) best = e; });
  best = Object.assign({}, best, { carry: standingCarry() });
  if (!(best.splits || {}).Parents) {
    const m = (best.splits || {}).Mum || {}, d = (best.splits || {}).Dad || {}; const par = {};
    CIRCLE.forEach(p => { par[p] = Math.round(((Number(m[p]) || 0) + (Number(d[p]) || 0)) / 2 * 10) / 10; });
    best = Object.assign({}, best, { splits: Object.assign({}, best.splits, { Parents: par }) });
  }
  return best;
}
export const cfg = () => cfgFor(S.year);

/* ---------- who can see what ---------- */
export const isSibling = r => PEOPLE.includes(r);
/* Victor and Theresa (and their joint presents) are only for the circle: Dube, Emeka and Chioma. */
export const isParentGift = r => PARENTS.includes(r) || r === "Parents";
export const inCircle = (who = S.me) => !who || CIRCLE.includes(who);
export const canSee = r => canSeeFor(S.me, r);
export const myRecips = () => recipsFor(S.me);
/* Your own list hides what the others are planning. */
export const hiddenFor = r => !!S.me && S.me === r && isSibling(r);
/* A joint present for Mum & Dad shows on both of their lists. */
export const isFor = (i, r) => i.for === r || (i.for === "Parents" && (r === "Mum" || r === "Dad"));
export function yearItems() { return S.items.filter(i => Number(i.year) === S.year && canSee(i.for)); }
/* Lists: this year's items plus anything from earlier years that was never bought. */
export function listItems() { return S.items.filter(i => canSee(i.for) && (Number(i.year) === S.year || (i.status !== "bought" && Number(i.year) < S.year))); }
/* On your own list you only see ideas you added yourself (or imported ones), never others' suggestions or ones you removed. */
export function visibleOnOwn(i) { return !i.hiddenByOwner && (!i.addedBy || i.addedBy === i.for); }
export const isSurprise = i => isSibling(i.for) && !visibleOnOwn(i);
export function shownItems(r) { const all = listItems().filter(i => isFor(i, r)); return hiddenFor(r) ? all.filter(visibleOnOwn) : all; }
export function isGiven(i) { return i.status === "bought" && !!i.given; }
/* Can the signed-in person know this item exists at all? Their own list shows only what they asked for,
   plus anything that has been given to them. */
export function visibleToMe(i) { if (!canSee(i.for)) return false; return !(S.me === i.for && isSibling(i.for)) || visibleOnOwn(i) || isGiven(i); }
/* On my own list I see the wish but none of its progress. */
export const progressHidden = i => hiddenFor(i.for) && !isGiven(i);
/* You can change an idea unless it's a wish someone else wrote for themselves. */
export function canEdit(i) {
  if (!S.me || S.readonly) return false;
  if (i.for === S.me) return visibleOnOwn(i);
  return !isSibling(i.for) || !visibleOnOwn(i) || !i.addedBy;
}
export const canEditProfile = r => r === S.me || (isParentGift(r) && inCircle());
export function canRate(i) { return isGiven(i) && (isSibling(i.for) ? S.me === i.for : !!S.me); }

/* ---------- budgets ---------- */
export function shareOf(i, r) { return i.for === r ? 1 : (i.for === "Parents" && (r === "Mum" || r === "Dad")) ? 0.5 : 0; }
export function spentIn(r, y) { return S.items.filter(i => shareOf(i, r) && i.status === "bought" && Number(i.year) === y).reduce((a, i) => a + (Number(i.price) || 0) * shareOf(i, r), 0); }
/* Carry-over (when switched on): an overspend comes off next year's budget straight away, capped at £50.
   An underspend (including a year with nothing bought) is added in full, from 1 January of the new year. Years before the app started don't carry. */
export function budgetFor(r, y, depth = 0) {
  const base = Number(cfgFor(y).budgets[r]) || 0; let carry = 0, pending = 0;
  if (cfgFor(y).carry && y > APP_START && depth < 30) {
    const prev = budgetFor(r, y - 1, depth + 1); const diff = Math.round((prev.total - spentIn(r, y - 1)) * 100) / 100;
    if (diff < 0) carry = Math.max(diff, -OVERSPEND_CAP);
    else if (todayDate() >= new Date(y, 0, 1)) carry = diff;
    else pending = diff;
  }
  return { base, carry, pending, total: Math.round((base + carry) * 100) / 100 };
}
export function budgetInfo(r) { return budgetFor(r, S.year, 0); }
/* Up to 10% over is a nudge ("slight"); more than that is "over". */
export function overState(spent, total) { if (!total || spent <= total) return ""; return spent <= total * 1.10 ? "slight" : "over"; }
export function spendFor(r) { let bought = 0, planned = 0; listItems().filter(i => shareOf(i, r)).forEach(i => { const p = (Number(i.price) || 0) * shareOf(i, r); if (i.status === "bought") bought += p; else if (i.status === "claimed") planned += p; }); return { bought, planned }; }

/* ---------- who owes whom ----------
   The rules, all in this section:
   1. Each bought gift with a price and a sibling who paid is split by that year's agreed shares, to the penny.
   2. A share is settled by a payment linked to that gift, from that person to whoever paid. It's then locked at
      what was paid, so a later change to the split doesn't touch it; the buyer's own share takes up the difference.
      Extra copies of the same payment (a double-tapped save) are ignored.
   3. Every other payment, a one-off "X paid Y" or a linked one whose gift has since changed, counts as money
      from one to the other in its own year, and is always listed so nothing counts without being seen.
   4. What two people owe each other is their unsettled shares plus those payments, for that year. */
const pen = v => Math.round((Number(v) || 0) * 100) / 100;
export const moneyItem = i => i.status === "bought" && PEOPLE.includes(i.paidBy) && Number(i.price) > 0;
/* Every payment settling one person's share of a gift, newest first. Normally one. */
export function sharePayments(i, p) {
  if (!i || !i.id || !i.paidBy || p === i.paidBy || !canSeeFor(p, i.for)) return [];
  return S.payments.filter(x => x.itemId === i.id && x.from === p && x.to === i.paidBy).sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
}
export function sharePayment(i, p) { return sharePayments(i, p)[0]; }
export function sharesOf(i) {
  const sp = cfgFor(Number(i.year)).splits[i.for] || {}; const tot = Object.values(sp).reduce((a, b) => a + (Number(b) || 0), 0) || 100;
  const price = pen(i.price), out = PEOPLE.filter(p => Number(sp[p]) > 0).map(p => ({ p, pct: Number(sp[p]) / tot * 100, amt: pen(price * Number(sp[p]) / tot) }));
  if (!(i.status === "bought" && PEOPLE.includes(i.paidBy))) return out;
  PEOPLE.forEach(p => { if (!canSeeFor(p, i.for)) return; /* the cousins never have a share of Victor and Theresa's presents */ const pm = sharePayment(i, p); if (!pm) return;
    const s = out.find(x => x.p === p); if (s) Object.assign(s, { amt: pen(pm.amount), locked: true }); else out.push({ p, pct: 0, amt: pen(pm.amount), locked: true }); });
  const mine = out.find(s => s.p === i.paidBy), others = out.filter(s => s.p !== i.paidBy).reduce((a, s) => a + s.amt, 0);
  if (mine) mine.amt = pen(Math.max(0, price - others));
  if (price) out.forEach(s => { s.pct = s.amt / price * 100; });
  return out;
}
/* Someone has paid back their share, so the price and who paid are fixed. */
export function paidBack(i) { return !!(i && i.id && moneyItem(i) && S.payments.some(x => x.itemId === i.id && x.to === i.paidBy && x.from !== i.paidBy)); }
/* Every line of money for a year: { kind: "item", i, from (owes), to, amt, paid, pid } or { kind: "pay", p, from (paid), to, amt }. */
export function moneyLines(year = S.year) {
  const used = new Set(), out = [];
  S.items.filter(moneyItem).forEach(i => sharesOf(i).forEach(s => {
    if (s.p === i.paidBy) return;
    const pms = sharePayments(i, s.p); pms.forEach(x => used.add(x.id));
    if (Number(i.year) === year && s.amt >= 0.005) out.push({ kind: "item", i, from: s.p, to: i.paidBy, amt: s.amt, paid: pms.length > 0, pid: pms[0] && pms[0].id });
  }));
  S.payments.forEach(p => {
    if (used.has(p.id) || Number(p.year) !== year || !PEOPLE.includes(p.from) || !PEOPLE.includes(p.to) || p.from === p.to || !(pen(p.amount) > 0)) return;
    out.push({ kind: "pay", p, from: p.from, to: p.to, amt: pen(p.amount) });
  });
  return out;
}
/* How much a line moves debt from -> to: an unpaid share adds to what "from" owes; a payment takes it off. */
const owed = l => l.kind === "item" ? (l.paid ? 0 : l.amt) : -l.amt;
export function ledger() {
  const paid = {}, share = {}, net = {}; PEOPLE.forEach(p => { paid[p] = 0; share[p] = 0; net[p] = 0; });
  const bought = yearItems().filter(moneyItem);
  bought.forEach(i => { paid[i.paidBy] += pen(i.price); sharesOf(i).forEach(({ p, amt }) => { share[p] += amt; }); });
  moneyLines().forEach(l => { const v = owed(l); net[l.from] -= v; net[l.to] += v; });
  PEOPLE.forEach(p => { net[p] = pen(net[p]); });
  /* Fewest payments that clear everything (for the spreadsheet export): biggest debtor pays biggest creditor. */
  const cred = PEOPLE.filter(x => net[x] > 0.005).map(x => ({ x, v: net[x] })).sort((a, b) => b.v - a.v);
  const debt = PEOPLE.filter(x => net[x] < -0.005).map(x => ({ x, v: -net[x] })).sort((a, b) => b.v - a.v);
  const transfers = []; let i = 0, j = 0;
  while (i < debt.length && j < cred.length) { const v = pen(Math.min(debt[i].v, cred[j].v)); transfers.push({ from: debt[i].x, to: cred[j].x, amt: v }); debt[i].v -= v; cred[j].v -= v; if (debt[i].v < 0.005) i++; if (cred[j].v < 0.005) j++; }
  return { net, transfers, paid, share, bought };
}

/* ---------- seasons and birthdays ---------- */
export const BDAY_WINDOW = 30, BDAY_URGENT = 7;
/* Christmas look runs 1 November to 6 January; the countdown runs 1 November to Christmas Day. */
export function inXmasSeason() { const t = todayDate(), m = t.getMonth(); return m === 10 || m === 11 || (m === 0 && t.getDate() <= 6); }
export function xmasCountdownOn() { const t = todayDate(); return t.getMonth() === 10 || (t.getMonth() === 11 && t.getDate() <= 25); }
export function daysToXmas() { const t = todayDate(); let x = new Date(t.getFullYear(), 11, 25); if (t > x) x = new Date(t.getFullYear() + 1, 11, 25); return Math.round((x - t) / 864e5); }
export function countdownText() {
  const t = todayDate();
  if (t.getMonth() === 11 && t.getDate() > 25) return "Hope it was a good one";
  const d = daysToXmas();
  if (d === 0) return "Merry Christmas!"; if (d === 1) return "Christmas Eve. One sleep to go";
  return d + " sleeps till Christmas";
}
export function bdayParts(r) { const b = (S.prefs[r] || {}).birthday; if (!b || !/^\d{2}-\d{2}$/.test(b)) return null; const [mm, dd] = b.split("-").map(Number); return { mm, dd }; }
export function bdayInfo(r) {
  const b = bdayParts(r); if (!b) return null; const t = todayDate();
  let next = new Date(t.getFullYear(), b.mm - 1, b.dd); if (next < t) next = new Date(t.getFullYear() + 1, b.mm - 1, b.dd);
  const days = Math.round((next - t) / 864e5);
  return { days, year: next.getFullYear(), label: next.getDate() + " " + MONTHS[next.getMonth()], soon: days <= BDAY_WINDOW, urgent: days <= BDAY_URGENT };
}
export function bdayText(r, short) {
  const b = bdayInfo(r); if (!b || !b.soon) return "";
  const who = r === S.me ? "Your" : r + "'s";
  if (b.days === 0) return r === S.me ? "Happy birthday!" : short ? "Birthday today" : `It's ${r}'s birthday today`;
  if (short) return b.days === 1 ? "Birthday tomorrow" : `Birthday in ${b.days} days`;
  return b.days === 1 ? `${who} birthday is tomorrow` : `${who} birthday is in ${b.days} days`;
}
/* The day a gift is meant for: the birthday in its year, or Christmas Day. */
export function giftDay(i) { if (i.occasion === "birthday") { const b = bdayParts(i.for); if (b) return new Date(Number(i.year), b.mm - 1, b.dd); } return new Date(Number(i.year), 11, 25); }
export function toMarkGiven() { return S.items.filter(i => i.status === "bought" && !i.given && (i.paidBy || i.claimedBy) === S.me && todayDate() > giftDay(i)).sort((a, b) => giftDay(a) - giftDay(b)); }

/* ---------- gift profiles, history and taste ---------- */
export const SIZE_FIELDS = [["tops", "Tops / shirts"], ["trousers", "Trousers (waist / leg)"], ["shoes", "Shoes (UK)"], ["dress", "Dress / suit"], ["otherSizes", "Other sizes (ring, watch, hat…)"]];
export const FAV_FIELDS = [["colours", "Favourite colours"], ["brands", "Favourite brands or shops"], ["hobbies", "Hobbies & interests"], ["scents", "Scents / fragrances"]];
export const profileOf = r => S.prefs[r] || {};
export function profileSummary(r) {
  const p = profileOf(r), s = p.sizes || {}, f = p.favs || {}; const out = [];
  const sz = SIZE_FIELDS.filter(([k]) => s[k]).map(([k, l]) => `${l.split(" (")[0]}: ${s[k]}`);
  if (sz.length) out.push(["Sizes", sz.join(" · ")]);
  const fv = FAV_FIELDS.filter(([k]) => f[k]).map(([k, l]) => `${l.replace("Favourite ", "").replace(" or shops", "")}: ${f[k]}`);
  if (fv.length) out.push(["Likes", fv.join(" · ")]);
  if (p.dislikes) out.push(["Not keen on", p.dislikes]);
  if (p.text) out.push(["Notes", p.text]);
  const b = bdayParts(r); if (b) out.push(["Birthday", b.dd + " " + MONTHS[b.mm - 1]]);
  return out;
}
export function profileText(r) { const s = profileSummary(r); return s.length ? s.map(([k, v]) => k + ": " + v).join("; ") : "none noted"; }
export function receivedFor(r) { return S.items.filter(i => i.for === r && isGiven(i)).sort((a, b) => Number(b.year) - Number(a.year) || String(a.title).localeCompare(b.title)); }
export function tasteFor(r) {
  const rated = S.items.filter(i => i.for === r && i.rating && i.rating.stars);
  const avg = rated.length ? rated.reduce((a, i) => a + Number(i.rating.stars), 0) / rated.length : 0;
  const tagCount = {}; rated.forEach(i => (i.rating.tags || []).forEach(t => { tagCount[t] = (tagCount[t] || 0) + 1; }));
  return { rated, avg, loved: rated.filter(i => i.rating.stars >= 4), missed: rated.filter(i => i.rating.stars <= 2), tags: Object.entries(tagCount).sort((a, b) => b[1] - a[1]) };
}

/* ---------- Christmas progress ---------- */
export const STAGES = [["ordered", "Ordered"], ["arrived", "Arrived"], ["wrapped", "Wrapped"]];
export function sortedFor(r) { return S.items.some(i => i.status === "bought" && Number(i.year) === S.year && i.occasion !== "birthday" && isFor(i, r)); }
export function xmasProgress() {
  const others = myRecips().filter(r => r !== S.me);
  const bought = S.items.filter(i => i.status === "bought" && Number(i.year) === S.year && i.occasion !== "birthday" && i.for !== S.me && canSee(i.for));
  return { others, done: others.filter(sortedFor), post: bought.filter(i => (i.stage || "ordered") === "ordered").length, toWrap: bought.filter(i => i.stage === "arrived").length, wrapped: bought.filter(i => i.stage === "wrapped").length };
}

/* ---------- old ideas carried over from earlier years ---------- */
export function oldIdeas() { return S.items.filter(i => canSee(i.for) && i.status !== "bought" && Number(i.year) < S.year && Number(i.reviewedYear) !== S.year && (i.for !== S.me || !isSibling(i.for) || visibleOnOwn(i))); }

/* ---------- top-3 voting: each buyer ranks up to 3 gifts per person (3, 2, 1 points) ---------- */
/* Who chips in for presents for r: everyone else who can see r's presents. */
export function payersFor(r) { return PEOPLE.filter(p => p !== r && canSeeFor(p, r)); }
export function votersFor(r) { return PEOPLE.filter(p => p !== r && canSeeFor(p, r)); }
export function pickDocId(r, voter) { return S.year + "_" + r + "_" + voter; }
export function myPicks(r) { const d = S.picks.find(x => x.id === pickDocId(r, S.me)); return d && Array.isArray(d.ids) ? d.ids : []; }
export function votable(r) { return listItems().filter(i => i.for === r && i.status !== "bought" && !i.hiddenByOwner); }
export function pickScores(r) {
  const ok = new Set(votable(r).map(i => i.id)); const sc = {};
  S.picks.filter(x => Number(x.year) === S.year && x.for === r && votersFor(r).includes(x.voter)).forEach(x => (x.ids || []).slice(0, 3).forEach((id, k) => { if (!ok.has(id)) return; sc[id] = sc[id] || { id, pts: 0, firsts: 0, votes: [] }; sc[id].pts += 3 - k; if (k === 0) sc[id].firsts++; sc[id].votes.push({ voter: x.voter, rank: k + 1 }); }));
  return Object.values(sc).sort((a, b) => b.pts - a.pts || b.firsts - a.firsts || String((byId(a.id) || {}).title).localeCompare((byId(b.id) || {}).title));
}
export function topPickId(r) { const s = pickScores(r); if (!s.length) return null; if (s[1] && s[1].pts === s[0].pts && s[1].firsts === s[0].firsts) return null; return s[0].id; }

/* ---------- suggested changes to budgets and splits ---------- */
export function openProposal() { return S.proposals.filter(p => p.status === "open").sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] || null; }
export function needsMyOk(p) { return !!(p && S.me && !(p.approvals || {})[S.me]); }
/* What a proposal would change, as plain data: [{kind, who, from, to}] */
export function proposalDiff(p) {
  const cur = cfgFor(Number(p.fromYear)); const out = [];
  myRecips().forEach(r => { const a = Number(cur.budgets[r]) || 0, b = Number((p.budgets || {})[r]) || 0; if (a !== b) out.push({ kind: "budget", who: r, from: a, to: b }); });
  myRecips().forEach(r => { const a = cur.splits[r] || {}, b = (p.splits || {})[r] || {}; const payers = PEOPLE.filter(x => x !== r && canSeeFor(x, r)); if (payers.some(x => (Number(a[x]) || 0) !== (Number(b[x]) || 0))) out.push({ kind: "split", who: r, from: payers.map(x => [x, Number(a[x]) || 0]), to: payers.map(x => [x, Number(b[x]) || 0]) }); });
  if (!!cur.carry !== !!p.carry) out.push({ kind: "carry", from: !!cur.carry, to: !!p.carry });
  return out;
}

/* ---------- things waiting for the signed-in person (the "For you" list on the home page) ---------- */
export function inbox() {
  const out = []; if (!S.me) return out;
  const pr = openProposal();
  if (needsMyOk(pr)) out.push({ k: "prop-" + pr.id, tone: "gold", title: `${pr.by} suggested new budgets or splits`, body: "It only applies once all five of you accept.", act: "Review", href: "#/money/rules" });
  const tmg = toMarkGiven();
  if (tmg.length) out.push({ k: "mg-" + tmg.map(i => i.id).join("."), title: tmg.length === 1 ? `Has ${tmg[0].title} been given?` : `${tmg.length} gifts you bought are past their day`, body: tmg.length === 1 ? `Mark it as given so ${label(tmg[0].for)} can ${isSibling(tmg[0].for) ? "see and rate it" : "have it in their history"}.` : "Mark them as given so they can be rated.", act: "Open", href: "#/item/" + tmg[0].id });
  const toRate = receivedFor(S.me).filter(i => !(i.rating && i.rating.stars)).length;
  if (toRate) out.push({ k: "rate-" + toRate, title: toRate === 1 ? "You've got a gift to rate" : `You've got ${toRate} gifts to rate`, body: "It helps everyone choose better next time.", act: "Rate", href: "#/p/" + S.me + "/received" });
  myRecips().map(x => ({ x, b: bdayInfo(x) })).filter(o => o.b && o.b.soon).sort((a, b) => a.b.days - b.b.days).forEach(({ x, b }) => {
    const claimed = listItems().filter(i => i.for === x && (i.status === "claimed" || (i.status === "bought" && i.occasion === "birthday" && Number(i.year) === b.year))).length;
    out.push({ k: "bd-" + x + "-" + b.year + "-" + (b.days === 0 ? "day" : b.urgent ? "wk" : "mo"), who: x, tone: b.urgent ? "warn" : "", title: bdayText(x), body: x === S.me ? "Make sure your wish list is up to date." : claimed ? `${b.label}. ${claimed} gift${claimed === 1 ? "" : "s"} claimed so far.` : `${b.label}. Nothing claimed yet.`, act: x === S.me ? "My list" : "See list", href: "#/p/" + x });
  });
  if (S.loaded.prefs && !(S.prefs[S.me] || {}).profileDone) out.push({ k: "fillprofile", title: "Add your sizes, likes and birthday", body: "So the others can get your presents right.", act: "Add", href: "#/profile/" + S.me + "/edit" });
  const old = oldIdeas().length;
  if (old) out.push({ k: "tidy-" + S.year, title: `${old} idea${old === 1 ? " is" : "s are"} carried over from earlier years`, body: "Keep the ones that are still wanted.", act: "Review", action: "tidy" });
  return out;
}

/* ---------- duplicates ---------- */
function words(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(w => w.length > 2 && !["the", "and", "for", "with", "one", "new", "set"].includes(w)); }
export function similar(a, b) { const A = new Set(words(a)), B = new Set(words(b)); if (!A.size || !B.size) return false; let n = 0; A.forEach(w => { if (B.has(w)) n++; }); return n / Math.min(A.size, B.size) >= 0.6; }

/* ---------- search and export: never leak a surprise ---------- */
export function searchItems(q) {
  q = String(q || "").trim().toLowerCase(); if (q.length < 2) return [];
  return S.items.filter(i => visibleToMe(i) && [i.title, i.note, i.link].join(" ").toLowerCase().includes(q)).sort((a, b) => Number(b.year) - Number(a.year)).slice(0, 40);
}
export function exportable(i) { if (!canSee(i.for)) return false; if (!(S.me === i.for && isSibling(i.for))) return true; return isGiven(i) || (visibleOnOwn(i) && i.status !== "bought"); }

/* What a bought gift was for: Christmas, a birthday that has just gone, or the next birthday. */
export function occOptions(r) {
  const out = [{ v: "christmas:" + S.year, l: "Christmas " + S.year }]; const b = bdayParts(r); if (!b) return out;
  const t = todayDate(), y = t.getFullYear(), d = new Date(y, b.mm - 1, b.dd);
  const lab = (dt, suf) => `${label(r)}'s birthday (${dt.getDate()} ${MONTHS[dt.getMonth()]} ${dt.getFullYear()}${suf || ""})`;
  if (d < t) { out.push({ v: "birthday:" + y, l: lab(d, Math.round((t - d) / 864e5) <= 60 ? ", just gone" : "") }); out.push({ v: "birthday:" + (y + 1), l: lab(new Date(y + 1, b.mm - 1, b.dd)) }); }
  else out.push({ v: "birthday:" + y, l: lab(d) });
  return out;
}
export function occDefault(i) {
  if (i.status === "bought" && i.occasion) return i.occasion + ":" + i.year;
  const b = bdayParts(i.for);
  if (b) {
    const t = todayDate(), ago = Math.round((t - new Date(t.getFullYear(), b.mm - 1, b.dd)) / 864e5);
    if (ago >= 0 && ago <= 14) return "birthday:" + t.getFullYear();
    const bi = bdayInfo(i.for); if (bi && bi.soon && !(xmasCountdownOn() && bi.days > daysToXmas())) return "birthday:" + bi.year;
  }
  return "christmas:" + S.year;
}
export function parseOcc(v, fallbackYear) { const [o, y] = String(v || "").split(":"); return { occasion: o === "birthday" ? "birthday" : "christmas", year: Number(y) || fallbackYear || S.year }; }

/* What each pair of you owes the other, gift by gift. No routing through a third person,
   so every amount traces back to a purchase (handy for a shared Monzo split). */
export function pairs() {
  const lines = moneyLines(), out = [];
  for (let x = 0; x < PEOPLE.length; x++) for (let y = x + 1; y < PEOPLE.length; y++) {
    const a = PEOPLE[x], b = PEOPLE[y]; let bal = 0; /* bal > 0 means a owes b */
    if (!inCircle() && a !== S.me && b !== S.me) continue; /* the cousins only see what involves them */
    const mine = lines.filter(l => (l.from === a && l.to === b) || (l.from === b && l.to === a));
    if (!mine.length) continue;
    mine.forEach(l => { bal += (l.from === a ? 1 : -1) * owed(l); });
    bal = pen(bal);
    out.push({ a, b, from: bal >= 0 ? a : b, to: bal >= 0 ? b : a, amt: Math.abs(bal), lines: mine });
  }
  return out;
}
export const pairOf = (p, q) => pairs().find(x => (x.a === p && x.b === q) || (x.a === q && x.b === p));

/* ---------- what's new for me ----------
   S.seen is my own read marker, kept in meta/seen-<name>: { since, notesAt, items: { itemId: time } }.
   Anything newer than the latest of those for a gift is unread. Nothing shows until the marker has loaded. */
export function canTalk(i) { return !!i && visibleToMe(i) && !(S.me === i.for && isSibling(i.for)); }
const lastSeen = id => { const s = S.seen || {}; return [s.since, s.notesAt, id && (s.items || {})[id]].filter(Boolean).map(String).sort().pop() || ""; };
export function unreadComments(i) {
  if (!S.seen || !S.me || !canTalk(i)) return 0;
  const since = lastSeen(i.id); return S.comments.filter(c => c.itemId === i.id && c.by !== S.me && String(c.at || "") > since).length;
}
/* Everything that happened that involves me, newest first: comments on gifts I can talk about, payments someone
   else recorded for me, thank-yous, and gifts given to me. Surprises stay hidden: only gifts I'm allowed to see. */
export function notifications(seen) {
  if (!S.me) return [];
  const out = [], me = S.me, byId2 = id => S.items.find(x => x.id === id);
  S.comments.forEach(c => { const i = byId2(c.itemId); if (!i || c.by === me || !canTalk(i)) return;
    out.push({ kind: "comment", at: String(c.at || ""), who: c.by, i, text: String(c.text || ""), href: "#/item/" + i.id }); });
  S.payments.forEach(p => { if (!p.by || p.by === me || (p.from !== me && p.to !== me) || !p.createdAt) return;
    out.push({ kind: "payment", at: String(p.createdAt), who: p.by, p, href: "#/money/with/" + (p.from === me ? p.to : p.from) }); });
  S.items.forEach(i => {
    if (i.thanks && i.thanks.by && i.thanks.by !== me && i.thanks.at && visibleToMe(i)) out.push({ kind: "thanks", at: String(i.thanks.at), who: i.thanks.by, i, text: String(i.thanks.text || ""), href: "#/item/" + i.id });
    if (i.for === me && isSibling(me) && isGiven(i) && i.givenAt) out.push({ kind: "given", at: String(i.givenAt), who: i.paidBy || "", i, href: "#/item/" + i.id });
  });
  const keep = S.seen; if (seen) S.seen = seen; /* the page keeps showing what was new when you opened it */
  const since = lastSeen(null);
  const res = out.filter(n => n.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60)
    .map(n => Object.assign(n, { unread: !!S.seen && n.at > (n.kind === "comment" ? lastSeen(n.i.id) : since) }));
  S.seen = keep; return res;
}
export const unreadCount = () => notifications().filter(n => n.unread).length;
/* "A", "A and B", "A, B and C" */
export function listNames(xs) { xs = xs.map(label); return xs.length < 2 ? xs.join("") : xs.slice(0, -1).join(", ") + " and " + xs[xs.length - 1]; }
