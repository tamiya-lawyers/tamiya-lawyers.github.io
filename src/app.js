import { initializeApp } from "firebase/app";
import {
  initializeFirestore, persistentLocalCache, collection, doc, onSnapshot,
  addDoc, setDoc, updateDoc, deleteDoc, getDoc, getDocs, writeBatch, limit, query, increment
} from "firebase/firestore";
import {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence,
  onAuthStateChanged, signInWithEmailAndPassword, signOut
} from "firebase/auth";
import { firebaseConfig, ADMIN_EMAILS } from "./firebase-config.js";
import { DOWNLOAD_URL } from "./site.js";
import { SEED } from "./seed.js";

const SPECS = ["جنائي","أحوال شخصية","مدني","قضايا عسكرية","عمالي","إداري وتعويضات","عقود وتوثيق"];
const MAX_OFFICE = 6;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const isImg = s => typeof s === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
const idOk = s => typeof s === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(s);
const httpsOk = s => typeof s === "string" && /^https:\/\/[^\s"'<>]+$/.test(s);

const app = initializeApp(firebaseConfig);
const db = initializeFirestore(app, { localCache: persistentLocalCache() });
const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] });

let spec = "الكل", lawyers = [], requests = [], current = null, admin = false, loaded = false, editingId = null;
let area = "الكل", tips = [], places = [], ads = [];
let form = { photo: null, cover: null, office: [] }, pending = 0;
let unsubReq = null;
const imgCache = new Map();

/* ---------- helpers ---------- */
const initials = n => String(n || "").trim().split(/\s+/).slice(0, 2).map(w => w[0] || "").join(" ");
const shortGrade = g => String(g || "").replace(/^مقيدة? أمام /, "");
const avatarInner = l => esc(initials(l.name)) + (isImg(l.photo) ? `<img src="${l.photo}" alt="">` : "");
const intl = p => "20" + String(p).replace(/^0/, "");
async function loadImage(id) {
  if (!idOk(id)) return null;
  if (imgCache.has(id)) return imgCache.get(id);
  try {
    const s = await getDoc(doc(db, "images", id));
    const d = s.exists() ? s.data().data : null;
    const v = isImg(d) ? d : null;
    imgCache.set(id, v);
    return v;
  } catch (e) { return null; }
}

/* ---------- rendering ---------- */
function chips() {
  $("chips").innerHTML = ["الكل", ...SPECS].map(s => `<button class="chip" type="button" aria-pressed="${s === spec}" data-s="${esc(s)}">${esc(s)}</button>`).join("");
}
function render() {
  const q = $("q").value.trim();
  renderAreas();
  const rows = lawyers
    .filter(l => (spec === "الكل" || String(l.spec || "").includes(spec)) && (area === "الكل" || l.area === area) && (!q || [l.name, l.addr, l.spec, l.area].some(v => String(v || "").includes(q))))
    .sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (a.example ? 1 : 0) - (b.example ? 1 : 0) || String(a.name).localeCompare(String(b.name), "ar"));
  $("count").textContent = rows.length ? `${rows.length} محامي` : "";
  if (!loaded) { $("list").innerHTML = ""; return; }
  if (!lawyers.length) {
    $("list").innerHTML = `<p class="empty">الدليل لسه فاضي. أول ما المحامين يتضافوا هيظهروا هنا.</p>`;
    return;
  }
  const cards = rows.map(l => `
    <button class="card${l.featured ? " featured" : ""}" type="button" data-id="${esc(l.id)}">
      <span class="avatar" aria-hidden="true">${avatarInner(l)}</span>
      <span class="info"><span class="name">${esc(l.name)}${l.featured ? '<span class="badge">مميز</span>' : ""}${l.example ? '<span class="badge ex">تجريبي</span>' : ""}</span>
      <span class="meta">${esc([l.spec, l.area || l.addr].filter(Boolean).join(" · ") || "البيانات بتتكمل")}</span></span>
      ${l.grade ? `<span class="grade">${esc(shortGrade(l.grade))}</span>` : "<span></span>"}
    </button>`);
  const ad = adHTML();
  if (ad && cards.length) cards.splice(Math.min(3, cards.length), 0, ad);
  $("list").innerHTML = cards.length ? cards.join("") : `<p class="empty">مفيش محامي بالاسم ده. جرّب كلمة تانية أو اختار "الكل".</p>`;
}
function renderAreas() {
  const counts = {};
  lawyers.forEach(l => { if (l.area) counts[l.area] = (counts[l.area] || 0) + 1; });
  const list = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b, "ar"));
  if (area !== "الكل" && !counts[area]) area = "الكل";
  $("areas").hidden = list.length < 2;
  $("areas").innerHTML = ["الكل", ...list].map(a => `<button class="chip" type="button" aria-pressed="${a === area}" data-a="${esc(a)}">${a === "الكل" ? "كل المناطق" : esc(a)}</button>`).join("");
  $("areaList").innerHTML = list.map(a => `<option value="${esc(a)}">`).join("");
}
let adTurn = Math.floor(Math.random() * 1000);
function adHTML() {
  const live = ads.filter(a => a.active !== false && a.title);
  if (!live.length) return "";
  const a = live[adTurn % live.length];
  const phoneOk = /^0\d{8,10}$/.test(a.phone || "");
  const href = httpsOk(a.link) ? a.link : phoneOk ? "tel:" + a.phone : "";
  const inner = `${isImg(a.image) ? `<img src="${a.image}" alt="">` : "<span></span>"}
    <span><span class="tag">إعلان</span><strong>${esc(a.title)}</strong>${a.text ? `<span class="meta">${esc(a.text)}</span>` : ""}${phoneOk ? `<span class="meta phone">${esc(a.phone)}</span>` : ""}</span>`;
  return href ? `<a class="ad" href="${esc(href)}" target="_blank" rel="noopener">${inner}</a>` : `<div class="ad">${inner}</div>`;
}
function renderRequests() {
  $("ownerPanel").hidden = !admin || !requests.length;
  $("reqTitle").textContent = `طلبات التسجيل (${requests.length})`;
  $("reqList").innerHTML = requests.map(r => `
    <div class="req">
      <div><strong>${esc(r.name)}</strong> · ${esc(r.spec)} · ${esc(shortGrade(r.grade))}</div>
      <div class="meta">${esc(r.addr)} · <span class="phone">${esc(r.phone)}</span></div>
      <div class="actions"><button class="btn primary" type="button" data-ok="${esc(r.id)}">قبول</button><button class="btn danger" type="button" data-no="${esc(r.id)}">رفض</button></div>
    </div>`).join("");
}
function renderAdmin() {
  $("adminBar").hidden = !admin;
  $("loginOpen").hidden = admin;
  $("regOpen").textContent = admin ? "أضف محامي" : "سجّل كمحامي";
  $("seedBtn").hidden = !(admin && loaded && !lawyers.some(l => !l.example) && !lawyers.length);
  document.querySelectorAll("main [data-add]").forEach(b => b.hidden = !admin);
  renderRequests(); renderTips(); renderPlaces(); renderAdsAdmin();
}

/* ---------- tips / places / ads ---------- */
const ITEM_SCHEMA = {
  tips: { title: "نصيحة قانونية", fields: [
    { k: "title", l: "العنوان", req: 1, max: 100 },
    { k: "body", l: "النصيحة", area: 1, req: 1, max: 2000 },
    { k: "author", l: "كاتبها (اختياري)", max: 80, list: "lawyerNames" }] },
  places: { title: "جهة مهمة", fields: [
    { k: "name", l: "اسم الجهة", req: 1, max: 100 },
    { k: "kind", l: "النوع", opts: ["محكمة", "نيابة", "شهر عقاري", "قسم شرطة", "سجل مدني", "مصلحة حكومية", "بنك", "أخرى"] },
    { k: "addr", l: "العنوان", max: 160 },
    { k: "phone", l: "التليفون", type: "tel", max: 15 },
    { k: "hours", l: "مواعيد العمل", max: 80, ph: "مثال: من 8 الصبح لـ 2 الضهر، ماعدا الجمعة" },
    { k: "mapUrl", l: "لينك الخريطة (اختياري)", type: "url", max: 300 }] },
  ads: { title: "إعلان", fields: [
    { k: "title", l: "اسم المكان أو الخدمة", req: 1, max: 60 },
    { k: "text", l: "وصف قصير", max: 120 },
    { k: "phone", l: "رقم التليفون", type: "tel", max: 15 },
    { k: "link", l: "لينك (اختياري)", type: "url", max: 300 },
    { k: "image", l: "صورة", img: 1 },
    { k: "active", l: "ظاهر في التطبيق", check: 1 }] }
};
let itemKind = null, itemId = null, itemImage = null;
function openItem(kind, it) {
  const S = ITEM_SCHEMA[kind]; itemKind = kind; itemId = it ? it.id : null; itemImage = it && isImg(it.image) ? it.image : null;
  $("itemTitle").textContent = (it ? "تعديل " : "إضافة ") + S.title;
  $("itemMsg").textContent = ""; $("itemMsg").className = "formMsg"; $("itemSave").disabled = false;
  $("itemFields").innerHTML = S.fields.map(f => {
    const v = it ? it[f.k] : (f.check ? true : "");
    const id = "if_" + f.k;
    if (f.check) return `<label class="check"><input id="${id}" type="checkbox"${v !== false ? " checked" : ""}>${esc(f.l)}</label>`;
    if (f.img) return `<div class="mediaRow"><span class="thumb" id="if_prev">${itemImage ? `<img src="${itemImage}" alt="">` : ""}</span><label class="fileBtn">${esc(f.l)}<input id="${id}" type="file" accept="image/*"></label></div>`;
    if (f.opts) return `<label>${esc(f.l)}<select id="${id}">${f.opts.map(o => `<option${o === v ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`;
    if (f.area) return `<label>${esc(f.l)}<textarea id="${id}" maxlength="${f.max}">${esc(v)}</textarea></label>`;
    return `<label>${esc(f.l)}<input id="${id}" type="${f.type || "text"}" maxlength="${f.max}"${f.type === "tel" || f.type === "url" ? ' dir="ltr"' : ""}${f.ph ? ` placeholder="${esc(f.ph)}"` : ""}${f.list ? ` list="${f.list}"` : ""} value="${esc(v)}"></label>`;
  }).join("") + `<datalist id="lawyerNames">${lawyers.filter(l => !l.example).map(l => `<option value="${esc(l.name)}">`).join("")}</datalist>`;
  const fi = $("if_image");
  if (fi) fi.addEventListener("change", async () => {
    const f = fi.files && fi.files[0]; fi.value = ""; if (!f) return;
    try { itemImage = await toDataUrl(f, 400, 1, .8); $("if_prev").innerHTML = `<img src="${itemImage}" alt="">`; }
    catch (e) { $("itemMsg").className = "formMsg err"; $("itemMsg").textContent = "ماقدرتش أفتح الصورة دي."; }
  });
  $("adsSheet").hidden = true;
  show($("item"));
}
$("itemForm").addEventListener("submit", async e => {
  e.preventDefault();
  const S = ITEM_SCHEMA[itemKind]; if (!S || !admin) return;
  const data = {}; const msg = $("itemMsg"); msg.className = "formMsg err";
  for (const f of S.fields) {
    const el = $("if_" + f.k);
    if (f.check) data[f.k] = !!el.checked;
    else if (f.img) data[f.k] = itemImage || null;
    else data[f.k] = String(el.value || "").trim().slice(0, f.max || 200);
    if (f.req && !data[f.k]) { msg.textContent = `اكتب ${f.l}.`; return; }
    if (f.type === "url" && data[f.k] && !httpsOk(data[f.k])) { msg.textContent = "اللينك لازم يبدأ بـ https://"; return; }
    if (f.type === "tel" && data[f.k]) { data[f.k] = data[f.k].replace(/[\s-]/g, "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d)); if (!/^0\d{6,10}$/.test(data[f.k])) { msg.textContent = "رقم التليفون مش مظبوط."; return; } }
  }
  $("itemSave").disabled = true; msg.className = "formMsg"; msg.textContent = "جاري الحفظ…";
  try {
    if (itemId) await updateDoc(doc(db, itemKind, itemId), data);
    else await addDoc(collection(db, itemKind), { ...data, createdAt: Date.now() });
    msg.textContent = "اتحفظ ✓";
    const back = itemKind === "ads";
    setTimeout(() => { closeAll(); if (back) openAds(); }, 700);
  } catch (err) { $("itemSave").disabled = false; msg.className = "formMsg err"; msg.textContent = "ماقدرتش أحفظ، اتأكد من النت."; }
});
async function removeItem(kind, id, btn) {
  if (!btn.dataset.armed) { btn.dataset.armed = "1"; btn.textContent = "متأكد؟"; return; }
  try { await deleteDoc(doc(db, kind, id)); } catch (e) { btn.textContent = "ماقدرتش أحذف"; }
}
const adminBtns = (kind, id) => admin ? `<div class="actions"><button class="btn ghost" type="button" data-edit="${kind}" data-id="${esc(id)}">تعديل</button><button class="btn danger" type="button" data-del="${kind}" data-id="${esc(id)}">حذف</button></div>` : "";
function renderTips() {
  const rows = [...tips].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  $("tipsList").innerHTML = rows.length ? rows.map(t => `
    <article class="item"><h3>${esc(t.title)}</h3><p>${esc(t.body)}</p>${t.author ? `<span class="meta">— ${esc(t.author)}</span>` : ""}${adminBtns("tips", t.id)}</article>`).join("")
    : `<p class="empty">لسه مفيش نصايح. قريب هتلاقي هنا نصايح قانونية من محامين طامية.</p>`;
}
function renderPlaces() {
  const rows = [...places].sort((a, b) => String(a.kind).localeCompare(String(b.kind), "ar") || String(a.name).localeCompare(String(b.name), "ar"));
  $("placesList").innerHTML = rows.length ? rows.map(p => {
    const tel = /^0\d{6,10}$/.test(p.phone || "") ? p.phone : "";
    const map = httpsOk(p.mapUrl) ? p.mapUrl : "";
    return `<article class="item">${p.kind ? `<span class="kind">${esc(p.kind)}</span>` : ""}<h3>${esc(p.name)}</h3>
      ${p.addr ? `<p>${esc(p.addr)}</p>` : ""}${p.hours ? `<p class="meta">المواعيد: ${esc(p.hours)}</p>` : ""}${tel ? `<p class="phone">${esc(tel)}</p>` : ""}
      ${tel || map ? `<div class="actions">${tel ? `<a class="btn primary" href="tel:${esc(tel)}">اتصل</a>` : ""}${map ? `<a class="btn ghost" href="${esc(map)}" target="_blank" rel="noopener">الخريطة</a>` : ""}</div>` : ""}
      ${adminBtns("places", p.id)}</article>`;
  }).join("") : `<p class="empty">لسه مفيش جهات متضافة. قريب هتلاقي هنا عناوين وأرقام المحكمة والنيابة والشهر العقاري وغيرهم.</p>`;
}
function renderAdsAdmin() {
  if (!admin) { $("adsAdmin").innerHTML = ""; return; }
  $("adsAdmin").innerHTML = ads.length ? ads.map(a => `
    <article class="item">${isImg(a.image) ? `<img src="${a.image}" alt="" style="width:64px;height:64px;border-radius:8px;object-fit:cover">` : ""}
      <h3>${esc(a.title)}</h3>${a.text ? `<p>${esc(a.text)}</p>` : ""}<span class="meta">${a.active === false ? "مخفي" : "ظاهر"}</span>${adminBtns("ads", a.id)}</article>`).join("")
    : `<p class="empty">مفيش إعلانات لسه.</p>`;
}
function openAds() { renderAdsAdmin(); show($("adsSheet")); }
$("adsBtn").addEventListener("click", openAds);
document.addEventListener("click", e => {
  const add = e.target.closest("[data-add]"); if (add && admin) { openItem(add.dataset.add, null); return; }
  const ed = e.target.closest("[data-edit]");
  if (ed && admin) { const arr = { tips, places, ads }[ed.dataset.edit]; const it = arr.find(x => x.id === ed.dataset.id); if (it) openItem(ed.dataset.edit, it); return; }
  const del = e.target.closest("[data-del]"); if (del && admin) removeItem(del.dataset.del, del.dataset.id, del);
});

/* ---------- tabs ---------- */
function setTab(t) {
  document.querySelectorAll(".tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
  ["lawyers", "tips", "places"].forEach(x => $("tab-" + x).hidden = x !== t);
}
document.querySelector(".tabs").addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) setTab(b.dataset.tab); });
function setHdr() { document.documentElement.style.setProperty("--hdr", document.querySelector("header").offsetHeight + "px"); }
window.addEventListener("resize", setHdr); setHdr();

/* ---------- consult ---------- */
$("consultBtn").addEventListener("click", () => {
  if (!current) return;
  $("consultTo").textContent = "للأستاذ " + current.name;
  $("consultMsg").textContent = ""; $("cText").value = "";
  $("detail").hidden = true; show($("consult"));
});
$("consultForm").addEventListener("submit", e => {
  e.preventDefault();
  const text = $("cText").value.trim(), name = $("cName").value.trim();
  if (text.length < 5) { $("consultMsg").textContent = "اكتب مشكلتك الأول."; return; }
  const msg = `السلام عليكم أستاذ ${current.name}،\n${name ? `أنا ${name}، و` : ""}عايز استشارة في الموضوع ده:\n${text}\n\n(من تطبيق محامين طامية الفيوم)`;
  bump(current.id, "consults");
  const a = document.createElement("a");
  a.href = "https://wa.me/" + intl(current.phone) + "?text=" + encodeURIComponent(msg);
  a.target = "_blank"; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
  closeAll();
});
$("callBtn").addEventListener("click", () => current && bump(current.id, "calls"));
$("waBtn").addEventListener("click", () => current && bump(current.id, "wa"));
$("shareLawyerBtn").addEventListener("click", () => current && bump(current.id, "shares"));
$("areas").addEventListener("click", e => { const b = e.target.closest("[data-a]"); if (!b) return; area = b.dataset.a; render(); });

/* ---------- sheets ---------- */
function show(el) { $("scrim").hidden = false; el.hidden = false; el.scrollTop = 0; }
function closeAll() { $("scrim").hidden = true; ["detail", "reg", "login", "consult", "item", "adsSheet"].forEach(id => $(id).hidden = true); }

/* ---------- stats ---------- */
const STAT_KEYS = ["views", "calls", "wa", "shares", "consults"];
function bump(id, key) {
  if (admin || !idOk(id) || !STAT_KEYS.includes(key)) return;
  setDoc(doc(db, "stats", id), { [key]: increment(1) }, { merge: true }).catch(() => {});
}
async function showStats(l) {
  $("dStats").hidden = !admin; $("dStats").innerHTML = "";
  if (!admin) return;
  try {
    const s = await getDoc(doc(db, "stats", l.id));
    const d = s.exists() ? s.data() : {};
    if (current !== l) return;
    const n = k => Number(d[k] || 0);
    $("dStats").innerHTML = [["مشاهدة", "views"], ["اتصال", "calls"], ["واتساب", "wa"], ["استشارة", "consults"], ["مشاركة", "shares"]]
      .map(([t, k]) => `<span>${n(k)} ${t}</span>`).join("");
  } catch (e) {}
}
async function openDetail(id) {
  current = lawyers.find(l => l.id === id); if (!current) return;
  const l = current;
  $("dName").textContent = l.name;
  $("dAvatar").innerHTML = avatarInner(l);
  $("dCover").innerHTML = "";
  const rows = [["التخصص", l.spec], ["درجة القيد", l.grade], l.years ? ["سنين الخبرة", l.years + " سنة"] : null, ["المنطقة", l.area], ["المكتب", l.addr], ["الموبايل", l.phone], ["موبايل تاني", l.phone2]].filter(r => r && r[1]);
  $("dRows").innerHTML = rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd${k.includes("موبايل") ? ' class="phone"' : ""}>${esc(v)}</dd></div>`).join("");
  const phoneOk = /^01[0125]\d{8}$/.test(l.phone || "");
  $("callBtn").hidden = $("waBtn").hidden = $("copyBtn").hidden = !phoneOk;
  $("consultBtn").hidden = !phoneOk;
  if (phoneOk) { $("callBtn").href = "tel:" + l.phone; $("waBtn").href = "https://wa.me/" + intl(l.phone); }
  const shareText = [`الأستاذ ${l.name}`, l.spec ? `التخصص: ${l.spec}` : "", l.addr ? `المكتب: ${l.addr}` : "", phoneOk ? `موبايل: ${l.phone}` : "", "", `من تطبيق محامين طامية الفيوم، نزّله من هنا: ${DOWNLOAD_URL}`].filter((x, i) => x || i === 4).join("\n");
  $("shareLawyerBtn").href = "https://wa.me/?text=" + encodeURIComponent(shareText);
  bump(l.id, "views");
  showStats(l);
  const map = httpsOk(l.mapUrl) ? l.mapUrl : "";
  $("mapBtn").hidden = !map; if (map) $("mapBtn").href = map;
  $("dOfficeWrap").hidden = true; $("dOffice").innerHTML = "";
  $("copyBtn").textContent = "انسخ الرقم";
  $("ownerActions").hidden = !admin;
  $("featBtn").textContent = l.featured ? "شيل علامة مميز" : "خليه مميز";
  $("delBtn").textContent = "احذف من الدليل"; $("delBtn").dataset.armed = "";
  show($("detail"));
  const cover = await loadImage(l.cover);
  if (current === l && cover) $("dCover").innerHTML = `<img src="${cover}" alt="">`;
  const office = (Array.isArray(l.office) ? l.office : []).filter(idOk);
  if (office.length) {
    const srcs = (await Promise.all(office.map(loadImage))).map((s, i) => [office[i], s]).filter(x => x[1]);
    if (current !== l) return;
    $("dOfficeWrap").hidden = !srcs.length;
    $("dOffice").innerHTML = srcs.map(([i, s]) => `<button type="button" data-big="${esc(i)}" aria-label="كبّر الصورة"><img src="${s}" alt="صورة المكتب"></button>`).join("");
  }
}

/* ---------- form ---------- */
function renderMedia() {
  $("pPhoto").innerHTML = esc(initials($("fName").value || "؟")) + (isImg(form.photo) ? `<img src="${form.photo}" alt="">` : "");
  const cover = form.cover && (form.cover.data || imgCache.get(form.cover.id));
  $("pCover").innerHTML = isImg(cover) ? `<img src="${cover}" alt="">` : "";
  $("pOffice").innerHTML = form.office.map((o, n) => {
    const s = o.data || imgCache.get(o.id);
    return `<span class="thumb">${isImg(s) ? `<img src="${s}" alt="">` : ""}<button type="button" data-rm="${n}" aria-label="شيل الصورة">×</button></span>`;
  }).join("");
  $("fOffice").disabled = form.office.length >= MAX_OFFICE;
}
async function openReg(l) {
  editingId = (l && l.id) || null;
  $("regForm").reset();
  form = { photo: null, cover: null, office: [] };
  $("formMsg").textContent = ""; $("formMsg").className = "formMsg"; $("upMsg").textContent = "";
  $("submitBtn").disabled = false;
  $("submitBtn").textContent = editingId ? "احفظ التعديل" : admin ? "أضف للدليل" : "ابعت";
  $("regTitle").textContent = editingId ? "تعديل بيانات المحامي" : admin ? "أضف محامي للدليل" : "سجّل بياناتك في الدليل";
  $("mediaFields").hidden = !admin; $("noMedia").hidden = admin;
  if (editingId) {
    $("fName").value = l.name || "";
    const have = String(l.spec || "");
    document.querySelectorAll("#fSpecs input").forEach(c => c.checked = have.includes(c.value));
    const g = $("fGrade"); if (l.grade && ![...g.options].some(o => o.value === l.grade)) g.add(new Option(l.grade, l.grade)); g.value = l.grade || g.options[0].value;
    $("fYears").value = l.years ?? "";
    $("fAddr").value = l.addr || "";
    $("fArea").value = l.area || "";
    $("fMap").value = httpsOk(l.mapUrl) ? l.mapUrl : "";
    $("fPhone").value = l.phone || "";
    $("fPhone2").value = l.phone2 || "";
    $("fConsent").checked = true;
    form.photo = isImg(l.photo) ? l.photo : null;
    form.cover = idOk(l.cover) ? { id: l.cover } : null;
    form.office = (Array.isArray(l.office) ? l.office : []).filter(idOk).map(id => ({ id }));
  }
  renderMedia();
  $("detail").hidden = true;
  show($("reg"));
  if (editingId) {
    await Promise.all([form.cover && loadImage(form.cover.id), ...form.office.map(o => loadImage(o.id))]);
    renderMedia();
  }
}

/* ---------- images ---------- */
function loadImgEl(file) {
  return new Promise((res, rej) => { const u = URL.createObjectURL(file); const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("decode")); im.src = u; });
}
async function toDataUrl(file, max, ratio, q) {
  let src = null;
  try { src = await createImageBitmap(file); } catch (e) { src = await loadImgEl(file); }
  const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
  let sx = 0, sy = 0, sw = w, sh = h;
  if (ratio) { if (w / h > ratio) { sw = h * ratio; sx = (w - sw) / 2; } else { sh = w / ratio; sy = (h - sh) / 2; } }
  const s = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(sw * s)); c.height = Math.max(1, Math.round(sh * s));
  c.getContext("2d").drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", q);
}
async function handleFiles(input, kind) {
  const files = [...(input.files || [])]; input.value = "";
  if (!files.length) return;
  pending++; $("submitBtn").disabled = true; $("upMsg").textContent = "جاري تجهيز الصور…";
  try {
    if (kind === "photo") form.photo = await toDataUrl(files[0], 320, 1, .78);
    else if (kind === "cover") form.cover = { data: await toDataUrl(files[0], 1280, 1.6, .78) };
    else {
      for (const f of files.slice(0, MAX_OFFICE - form.office.length)) { form.office.push({ data: await toDataUrl(f, 1280, 4 / 3, .75) }); renderMedia(); }
    }
    $("upMsg").textContent = files.length > MAX_OFFICE ? `أقصى عدد ${MAX_OFFICE} صور للمكتب.` : "";
  } catch (e) { $("upMsg").textContent = "ماقدرتش أفتح الصورة دي، جرّب صورة تانية."; }
  pending--; if (!pending) $("submitBtn").disabled = false;
  renderMedia();
}
async function saveImage(entry) {
  if (!entry) return null;
  if (entry.id) return entry.id;
  const ref = doc(collection(db, "images"));
  await setDoc(ref, { data: entry.data });
  imgCache.set(ref.id, entry.data);
  return ref.id;
}
async function dropImages(ids) {
  for (const id of ids) { if (idOk(id)) { try { await deleteDoc(doc(db, "images", id)); } catch (e) {} } }
}

/* ---------- events ---------- */
$("fSpecs").innerHTML = SPECS.map((s, i) => `<label><input type="checkbox" id="fs${i}" value="${esc(s)}">${esc(s)}</label>`).join("");
$("chips").addEventListener("click", e => { const b = e.target.closest(".chip"); if (!b) return; spec = b.dataset.s; chips(); render(); });
$("list").addEventListener("click", e => { const c = e.target.closest(".card"); if (c) openDetail(c.dataset.id); });
$("q").addEventListener("input", render);
$("scrim").addEventListener("click", closeAll);
document.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", closeAll));
$("regOpen").addEventListener("click", () => openReg(null));
$("loginOpen").addEventListener("click", () => { $("loginMsg").textContent = ""; show($("login")); });
$("logoutBtn").addEventListener("click", () => signOut(auth));
$("fName").addEventListener("input", () => { if (!form.photo) renderMedia(); });
$("fPhoto").addEventListener("change", e => handleFiles(e.target, "photo"));
$("fCover").addEventListener("change", e => handleFiles(e.target, "cover"));
$("fOffice").addEventListener("change", e => handleFiles(e.target, "office"));
$("pOffice").addEventListener("click", e => { const b = e.target.closest("[data-rm]"); if (!b) return; form.office.splice(+b.dataset.rm, 1); renderMedia(); });
$("dOffice").addEventListener("click", e => { const b = e.target.closest("[data-big]"); if (!b) return; const s = imgCache.get(b.dataset.big); if (!isImg(s)) return; $("lbImg").src = s; $("lightbox").hidden = false; });
$("lightbox").addEventListener("click", () => $("lightbox").hidden = true);
document.addEventListener("backbutton", () => {});
window.addEventListener("popstate", closeAll);

function copyText(text, btn, okText) {
  const done = () => { btn.textContent = okText; };
  try { navigator.clipboard.writeText(text).then(done, () => { prompt("انسخ:", text); }); }
  catch (e) { prompt("انسخ:", text); }
}
$("copyBtn").addEventListener("click", () => copyText(current.phone, $("copyBtn"), "اتنسخ ✓"));
$("shareBtn").addEventListener("click", () => copyText(DOWNLOAD_URL, $("shareBtn"), "اتنسخ لينك التنزيل ✓ ابعته لأي حد"));

$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const msg = $("loginMsg"); msg.className = "formMsg err"; msg.textContent = "";
  $("loginBtn").disabled = true;
  try {
    await signInWithEmailAndPassword(auth, $("lEmail").value.trim(), $("lPass").value);
    closeAll(); $("loginForm").reset();
  } catch (err) {
    msg.textContent = "الإيميل أو الباسورد غلط، أو مفيش نت.";
  }
  $("loginBtn").disabled = false;
});

$("regForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (pending) return;
  const msg = $("formMsg"); msg.className = "formMsg err";
  const norm = v => v.replace(/[\s-]/g, "").replace(/[٠-٩]/g, d => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
  const phone = norm($("fPhone").value), phone2 = norm($("fPhone2").value);
  const specs = [...document.querySelectorAll("#fSpecs input:checked")].map(c => c.value);
  const mapUrl = $("fMap").value.trim();
  const data = {
    name: $("fName").value.trim(), spec: specs.join("، "), grade: $("fGrade").value,
    years: $("fYears").value ? Math.min(70, Math.max(0, Math.round(Number($("fYears").value)))) : null,
    addr: $("fAddr").value.trim(), area: $("fArea").value.trim().slice(0, 40), phone, phone2, mapUrl
  };
  if (!data.name || !data.addr) { msg.textContent = "اكتب الاسم وعنوان المكتب."; return; }
  if (!specs.length) { msg.textContent = "اختار تخصص واحد على الأقل."; return; }
  const okP = p => /^01[0125]\d{8}$/.test(p);
  if (!okP(phone) || (phone2 && !okP(phone2))) { msg.textContent = "رقم الموبايل لازم يكون 11 رقم ويبدأ بـ 010 أو 011 أو 012 أو 015."; return; }
  if (mapUrl && !httpsOk(mapUrl)) { msg.textContent = "رابط اللوكيشن لازم يبدأ بـ https://"; return; }
  if (!$("fConsent").checked) { msg.textContent = "لازم توافق على نشر البيانات عشان تظهر في الدليل."; return; }
  $("submitBtn").disabled = true; msg.className = "formMsg"; msg.textContent = "جاري الحفظ…";
  try {
    if (admin) {
      const before = editingId ? lawyers.find(x => x.id === editingId) : null;
      const coverId = await saveImage(form.cover);
      const officeIds = [];
      for (const o of form.office) officeIds.push(await saveImage(o));
      const full = { ...data, photo: form.photo || null, cover: coverId, office: officeIds };
      if (editingId) await updateDoc(doc(db, "lawyers", editingId), full);
      else await addDoc(collection(db, "lawyers"), { ...full, featured: false, example: false, addedAt: Date.now() });
      if (before) {
        const keep = new Set([coverId, ...officeIds]);
        dropImages([before.cover, ...(before.office || [])].filter(id => id && !keep.has(id)));
      }
      msg.textContent = editingId ? "التعديل اتحفظ ✓" : "اتضاف للدليل ✓";
    } else {
      await addDoc(collection(db, "requests"), { ...data, sentAt: Date.now() });
      msg.textContent = "طلبك وصل ✓ هيظهر في الدليل بعد المراجعة.";
    }
    setTimeout(closeAll, 1300);
  } catch (err) {
    $("submitBtn").disabled = false; msg.className = "formMsg err";
    msg.textContent = "ماقدرتش أحفظ. اتأكد من النت وجرّب تاني.";
  }
});

$("reqList").addEventListener("click", async e => {
  const ok = e.target.closest("[data-ok]"), no = e.target.closest("[data-no]");
  const id = ok ? ok.dataset.ok : no ? no.dataset.no : null; if (!id) return;
  const r = requests.find(x => x.id === id); if (!r) return;
  e.target.disabled = true;
  try {
    if (ok) {
      const { id: _, sentAt, ...rest } = r;
      await addDoc(collection(db, "lawyers"), { ...rest, photo: null, cover: null, office: [], featured: false, example: false, addedAt: Date.now() });
    }
    await deleteDoc(doc(db, "requests", id));
  } catch (err) { e.target.disabled = false; }
});
$("editBtn").addEventListener("click", () => openReg(current));
$("featBtn").addEventListener("click", async () => {
  try { await updateDoc(doc(db, "lawyers", current.id), { featured: !current.featured }); closeAll(); } catch (err) {}
});
$("delBtn").addEventListener("click", async () => {
  const b = $("delBtn");
  if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "متأكد؟ دوس تاني للحذف"; return; }
  const l = current;
  try { await deleteDoc(doc(db, "lawyers", l.id)); closeAll(); dropImages([l.cover, ...(l.office || [])]); }
  catch (err) { b.textContent = "ماقدرتش أحذف، جرّب تاني"; }
});
$("seedBtn").addEventListener("click", async () => {
  const b = $("seedBtn"); b.disabled = true; b.textContent = "جاري النقل…";
  try {
    for (const [id, data] of Object.entries(SEED.images)) await setDoc(doc(db, "images", id), { data });
    const batch = writeBatch(db);
    for (const l of SEED.lawyers) { const { id, ...rest } = l; batch.set(doc(db, "lawyers", id), { addedAt: Date.now(), ...rest }); }
    await batch.commit();
    b.hidden = true;
  } catch (err) { b.disabled = false; b.textContent = "ماقدرتش أنقل، جرّب تاني"; }
});

/* ---------- data ---------- */
chips(); render();
const timer = setTimeout(() => { if (!loaded) $("status").textContent = "البيانات لسه ماوصلتش. اتأكد إن النت شغال."; }, 10000);
onSnapshot(collection(db, "lawyers"), snap => {
  lawyers = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  loaded = true; clearTimeout(timer);
  $("status").hidden = !snap.metadata.fromCache || lawyers.length > 0;
  if (!$("status").hidden) $("status").textContent = "مفيش نت دلوقتي، وده آخر حاجة اتحملت.";
  render(); renderAdmin();
}, () => {
  clearTimeout(timer); loaded = true; $("status").hidden = false;
  $("status").textContent = "ماقدرتش أحمّل الدليل. اتأكد من النت وافتح التطبيق تاني.";
  render();
});
onSnapshot(collection(db, "tips"), s => { tips = s.docs.map(d => ({ id: d.id, ...d.data() })); renderTips(); }, () => {});
onSnapshot(collection(db, "places"), s => { places = s.docs.map(d => ({ id: d.id, ...d.data() })); renderPlaces(); }, () => {});
onSnapshot(collection(db, "ads"), s => { ads = s.docs.map(d => ({ id: d.id, ...d.data() })); render(); renderAdsAdmin(); }, () => {});
onAuthStateChanged(auth, user => {
  admin = !!user && ADMIN_EMAILS.includes(String(user.email || "").toLowerCase());
  if (unsubReq) { unsubReq(); unsubReq = null; }
  requests = [];
  if (admin) {
    unsubReq = onSnapshot(collection(db, "requests"), snap => { requests = snap.docs.map(d => ({ id: d.id, ...d.data() })); renderRequests(); }, () => {});
  } else if (user) {
    signOut(auth);
  }
  renderAdmin();
});
