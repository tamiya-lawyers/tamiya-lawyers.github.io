import { initializeApp } from "firebase/app";
import {
  initializeFirestore, persistentLocalCache, collection, doc, onSnapshot,
  addDoc, setDoc, updateDoc, deleteDoc, getDoc, getDocs, writeBatch, limit, query
} from "firebase/firestore";
import {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence,
  onAuthStateChanged, signInWithEmailAndPassword, signOut
} from "firebase/auth";
import { firebaseConfig, ADMIN_EMAILS, DOWNLOAD_URL } from "./firebase-config.js";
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
  const rows = lawyers
    .filter(l => (spec === "الكل" || String(l.spec || "").includes(spec)) && (!q || [l.name, l.addr, l.spec].some(v => String(v || "").includes(q))))
    .sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (a.example ? 1 : 0) - (b.example ? 1 : 0) || String(a.name).localeCompare(String(b.name), "ar"));
  $("count").textContent = rows.length ? `${rows.length} محامي` : "";
  if (!loaded) { $("list").innerHTML = ""; return; }
  if (!lawyers.length) {
    $("list").innerHTML = `<p class="empty">الدليل لسه فاضي. أول ما المحامين يتضافوا هيظهروا هنا.</p>`;
    return;
  }
  $("list").innerHTML = rows.length ? rows.map(l => `
    <button class="card${l.featured ? " featured" : ""}" type="button" data-id="${esc(l.id)}">
      <span class="avatar" aria-hidden="true">${avatarInner(l)}</span>
      <span class="info"><span class="name">${esc(l.name)}${l.featured ? '<span class="badge">مميز</span>' : ""}${l.example ? '<span class="badge ex">تجريبي</span>' : ""}</span>
      <span class="meta">${esc([l.spec, l.addr].filter(Boolean).join(" · ") || "البيانات بتتكمل")}</span></span>
      ${l.grade ? `<span class="grade">${esc(shortGrade(l.grade))}</span>` : "<span></span>"}
    </button>`).join("") : `<p class="empty">مفيش محامي بالاسم ده. جرّب كلمة تانية أو اختار "الكل".</p>`;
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
  renderRequests();
}

/* ---------- sheets ---------- */
function show(el) { $("scrim").hidden = false; el.hidden = false; el.scrollTop = 0; }
function closeAll() { $("scrim").hidden = true; ["detail", "reg", "login"].forEach(id => $(id).hidden = true); }
async function openDetail(id) {
  current = lawyers.find(l => l.id === id); if (!current) return;
  const l = current;
  $("dName").textContent = l.name;
  $("dAvatar").innerHTML = avatarInner(l);
  $("dCover").innerHTML = "";
  const rows = [["التخصص", l.spec], ["درجة القيد", l.grade], l.years ? ["سنين الخبرة", l.years + " سنة"] : null, ["المكتب", l.addr], ["الموبايل", l.phone], ["موبايل تاني", l.phone2]].filter(r => r && r[1]);
  $("dRows").innerHTML = rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd${k.includes("موبايل") ? ' class="phone"' : ""}>${esc(v)}</dd></div>`).join("");
  const phoneOk = /^01[0125]\d{8}$/.test(l.phone || "");
  $("callBtn").hidden = $("waBtn").hidden = $("copyBtn").hidden = !phoneOk;
  if (phoneOk) { $("callBtn").href = "tel:" + l.phone; $("waBtn").href = "https://wa.me/" + intl(l.phone); }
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
    addr: $("fAddr").value.trim(), phone, phone2, mapUrl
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
