/* Shared state, constants and small helpers. No DOM in here, so the logic that builds on it can be unit tested. */
/* Everyone who buys and receives presents. */
export const PEOPLE = ["Emeka", "Dube", "Chioma", "Toby", "Oluchi"];
/* Victor and Theresa's presents are only for these three: the cousins never see them. */
export const CIRCLE = ["Emeka", "Dube", "Chioma"];
/* Mum and Dad are stored as "Mum" and "Dad" (all past data uses those names) and shown by their names. */
export const PARENTS = ["Mum", "Dad"];
export const NAMES = { Mum: "Theresa", Dad: "Victor", Parents: "Victor & Theresa" };
export const FULL_NAMES = { Mum: "Theresa Onwuezobe", Dad: "Victor Onwuezobe" };
export const RECIPS = PEOPLE.concat(PARENTS);
export const BUDGETED = RECIPS;
/* Can this person see presents for r? Everyone sees the five of you; only the circle sees Victor and Theresa. */
export const canSeeFor = (viewer, r) => !viewer || !(PARENTS.includes(r) || r === "Parents") || CIRCLE.includes(viewer);
export const recipsFor = viewer => RECIPS.filter(r => canSeeFor(viewer, r));
export const DEFAULT_CONFIG = {
  budgets: { Emeka: 330, Dube: 330, Chioma: 330, Toby: 0, Oluchi: 0, Mum: 150, Dad: 150 },
  splits: { Emeka: { Dube: 70, Chioma: 30 }, Dube: { Emeka: 70, Chioma: 30 }, Chioma: { Emeka: 50, Dube: 50 }, Mum: { Emeka: 35, Dube: 35, Chioma: 30 }, Dad: { Emeka: 40, Dube: 40, Chioma: 20 }, Parents: { Emeka: 37.5, Dube: 37.5, Chioma: 25 } }
};
/* The plan agreed for 2027 with Toby and Oluchi: £500 each a year, Victor and Theresa unchanged.
   Offered as a one-tap fill in "Suggest a change"; it only applies once everyone accepts. */
export const PLAN_2027 = {
  budgets: { Emeka: 500, Dube: 500, Chioma: 500, Toby: 500, Oluchi: 500, Mum: 150, Dad: 150 },
  splits: {
    Dube:   { Emeka: 32.5, Toby: 25, Oluchi: 22.5, Chioma: 20 },
    Emeka:  { Dube: 32.5, Toby: 25, Oluchi: 22.5, Chioma: 20 },
    Chioma: { Dube: 30, Emeka: 30, Toby: 24, Oluchi: 16 },
    Oluchi: { Dube: 30, Emeka: 30, Toby: 24, Chioma: 16 },
    Toby:   { Dube: 32.5, Emeka: 32.5, Oluchi: 21, Chioma: 14 }
  }
};
/* The most an overspend can take off the next year's budget. */
export const OVERSPEND_CAP = 50;
export const APP_START = 2026;
export const NOW_YEAR = new Date().getFullYear();
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

export const S = {
  db: null, config: null, items: [], payments: [], profiles: {}, proposals: [], prefs: {}, feedback: [], picks: [], comments: [], tokens: [], seen: null,
  loaded: { config: false, items: false, payments: false, profiles: false, proposals: false, prefs: false },
  err: "", stale: false, readonly: false,
  me: null, uid: null, email: "", authReady: false, importDone: null,
  login: { step: "signin", msg: "", email: "" },
  year: Math.max(Number(store("gift-year")) || NOW_YEAR, NOW_YEAR),
  ai: null, sample: undefined, downloads: undefined, assets: undefined,
  rankDraft: [], rateDraft: { stars: 0, tags: [] }, thanksPhoto: "", thanksPhotoId: "", fbKind: "idea"
};

export const label = r => NAMES[r] || r;
export const poss = r => label(r) + "'s";
export const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* £12 for whole pounds, £12.50 otherwise: fewer digits to read in lists. gbp() keeps the pence for money that changes hands. */
export const gbp = n => "£" + (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const quid = n => { const v = Math.round((Number(n) || 0) * 100) / 100; return Number.isInteger(v) ? "£" + v.toLocaleString("en-GB") : gbp(v); };
export function safeUrl(u) { try { const x = new URL(u); return (x.protocol === "https:" || x.protocol === "http:") ? x.href : ""; } catch (e) { return ""; } }
export function host(u) { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } }
export const stamp = () => new Date().toISOString();
export const byId = id => S.items.find(i => i.id === id);
export function todayDate() { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()); }
