// 老師控制台
import {
  auth, db, doc, getDoc, getDocFromServer, setDoc, updateDoc as fbUpdateDoc, deleteDoc, addDoc, collection, query, where,
  getDocs, onSnapshot, serverTimestamp, writeBatch, onAuthStateChanged, signOut,
  signInGoogle, isTeacher, uploadImage, resolveImage, esc, $, LETTERS, studentUrl,
  groupOfSeat, onTick, timerHtml, runTransaction, isRandomDraw, drawGroupsOf, watchVersion, keepAwake, cacheImage,
} from "./firebase.js";
import { renderScreen, qrSvg } from "./projection.js";
import { initTextSize } from "./textsize.js";

// 介面跟著視窗寬度自動放大，大螢幕不會縮在角落
initTextSize("teacher", document.getElementById("textsize-mount"), { baseWidth: 1250, min: window.innerWidth < 600 ? 1 : 1.15 });

// ---------- 共用 ----------
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2400);
}
// 送出去的指令：失敗或 6 秒還沒送到資料庫，就跳出提醒（以前手機按了沒送出去也不會知道）
function updateDoc(...args) {
  let done = false;
  const slow = setTimeout(() => { if (!done) toast("⏳ 還沒送到，網路可能不穩，請稍等或檢查網路"); }, 6000);
  return fbUpdateDoc(...args).then((r) => { done = true; clearTimeout(slow); return r; }, (e) => {
    done = true; clearTimeout(slow);
    toast("⚠️ 沒有送出去：" + (e.code === "permission-denied" ? "這個帳號沒有權限" : "請檢查網路後再按一次"));
    e.shown = true;
    throw e;
  });
}
window.addEventListener("unhandledrejection", (e) => {
  if (e.reason?.shown) { e.preventDefault(); return; }
  if (e.reason?.code) toast("⚠️ 沒有完成：" + e.reason.code);
});
// 有新版本：老師可能正在編輯課程，所以不自動重新整理，跳出按鈕讓老師自己按
watchVersion((v) => {
  const bar = document.createElement("div");
  bar.className = "update-bar";
  bar.innerHTML = `🆕 系統有新版本（${v}）<button class="btn sm">立刻更新</button>`;
  bar.querySelector("button").onclick = () => location.reload();
  document.body.appendChild(bar);
  return true;
});
window.addEventListener("offline", () => toast("⚠️ 網路斷了，按的東西不會同步到大螢幕"));
window.addEventListener("online", () => toast("✅ 網路恢復了"));
function show(id) { ["v-loading", "v-login", "v-app"].forEach((v) => $("#" + v).classList.toggle("hidden", v !== id)); }
function loadImages(root) {
  root.querySelectorAll("img[data-img]").forEach((img) => {
    resolveImage(img.dataset.img).then((src) => { img.src = src; });
    img.onclick = () => showImage(img.src); // 點圖片看大圖
  });
}
function showImage(src) {
  if (!src) return;
  const box = document.createElement("div");
  box.className = "lightbox";
  box.innerHTML = `<img src="${src}" alt="">`;
  box.onclick = () => box.remove();
  document.body.appendChild(box);
}
function modal(html) {
  const m = document.createElement("div");
  m.className = "modal";
  m.innerHTML = `<div class="card">${html}</div>`;
  // 手機點一下打開視窗時，同一下「點擊」會落在背景上把視窗關掉，所以剛打開的 0.5 秒內不理背景
  const born = Date.now();
  m.addEventListener("click", (e) => { if (e.target === m && Date.now() - born > 500) m.remove(); });
  document.body.appendChild(m);
  return m;
}
// 長按（約半秒）與點一下分開處理
function pressable(el, onTap, onLong) {
  let timer = null, long = false;
  el.addEventListener("pointerdown", () => {
    long = false;
    timer = setTimeout(() => { long = true; onLong(); }, 550);
  });
  const cancel = () => clearTimeout(timer);
  el.addEventListener("pointerup", () => { cancel(); if (!long) onTap(); });
  el.addEventListener("pointerleave", cancel);
  el.addEventListener("pointercancel", cancel);
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}
const sortByName = (a, b) => (a.name || a.title || "").localeCompare(b.name || b.title || "", "zh-Hant");

let me = null;
let safe = localStorage.getItem("safeMode") === "1";
let classes = [];
let lessons = [];

// ---------- 登入 ----------
$("#btn-login").onclick = async () => {
  try { await signInGoogle(); }
  catch (e) { const el = $("#login-err"); el.textContent = "登入失敗：" + (e.code || e.message); el.classList.remove("hidden"); }
};
$("#btn-logout").onclick = () => signOut(auth);

onAuthStateChanged(auth, async (u) => {
  me = u;
  if (!u) return show("v-login");
  if (!isTeacher(u)) {
    show("v-login");
    const el = $("#login-err");
    el.textContent = `${u.email || "這個帳號"} 不是老師帳號。`;
    el.classList.remove("hidden");
    await signOut(auth);
    return;
  }
  show("v-app");
  applySafe();
  fetch("version.json", { cache: "no-store" }).then((r) => r.json())
    .then((d) => { $("#app-version").textContent = "版本 " + d.v; }).catch(() => {});
  await reloadData();
  renderLive();
});

async function reloadData() {
  const [cs, ls] = await Promise.all([getDocs(collection(db, "classes")), getDocs(collection(db, "lessons"))]);
  classes = cs.docs.map((d) => ({ id: d.id, ...d.data() })).sort(sortByName);
  lessons = ls.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0));
}

// ---------- 分頁 ----------
document.querySelectorAll(".tabs button").forEach((b) => b.onclick = () => {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("active", x === b));
  ["live", "lessons", "gallery", "classes"].forEach((t) => $("#tab-" + t).classList.toggle("hidden", t !== b.dataset.tab));
  if (b.dataset.tab === "lessons") renderLessonList();
  if (b.dataset.tab === "gallery") renderGallery();
  if (b.dataset.tab === "classes") renderClasses();
  if (b.dataset.tab === "live" && !live.code) renderLive();
});

// ---------- 鏡像安全模式 ----------
$("#btn-safe").onclick = () => {
  safe = !safe;
  localStorage.setItem("safeMode", safe ? "1" : "0");
  applySafe();
  if (live.code) renderLiveBody();
};
function applySafe() {
  const b = $("#btn-safe");
  b.textContent = `🛡 鏡像安全模式：${safe ? "開" : "關"}`;
  b.classList.toggle("safe-on", safe);
}

// =====================================================================
// 上課
// =====================================================================
const live = {
  code: null, session: null, lesson: null, members: [], responses: [], roster: [], votes: [],
  selected: [], unsubs: [], unsubResp: null, respIndex: -1, writeTimer: null,
};

const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
async function newCode() {
  for (let i = 0; i < 20; i++) {
    let c = "";
    for (let j = 0; j < 4; j++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    const s = await getDoc(doc(db, "sessions", c));
    if (!s.exists()) return c;
  }
  throw new Error("無法產生課堂代碼");
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// 給學生看的版本：拿掉答案；配合題的右欄打亂順序
function stripActivity(a) {
  const s = {
    type: a.type, prompt: a.prompt || "", image: a.image || "",
    options: a.type === "choice" || a.type === "multi" ? (a.options || []) : [],
    askReason: !!a.askReason, reasonLabel: a.reasonLabel || "",
  };
  if (a.type === "match") {
    s.left = a.left || [];
    s.choices = shuffle(a.right || []);
  }
  // 畫圖題：學生平板依座號只顯示自己那一組的句子（大螢幕不顯示句子）
  // 抽籤畫圖：學生平板依 session.deals 顯示自己抽到的那一句
  if (isRandomDraw(a)) { s.deal = "random"; s.sentences = a.sentences || []; }
  else if (a.type === "draw") s.groups = (a.groups || []).map((g) => ({ name: g.name || "", seats: g.seats || "", text: g.text || "" }));
  return s;
}

// =====================================================================
// 抽籤畫圖：老師的控制台幫每位加入的學生派一句（晚到的也會補派）
// =====================================================================
// 派法：每一句被派到的人數盡量一樣多，同樣少的句子裡隨機挑一句
let dealTimer = null;
function scheduleDeals() {
  clearTimeout(dealTimer);
  // 等 1～1.5 秒把這段時間加入的人一起派，不要每來一個人就改一次課堂資料
  dealTimer = setTimeout(() => ensureDeals().catch((e) => toast("發籤失敗：" + (e.code || e.message))), 1000 + Math.random() * 500);
}
async function ensureDeals() {
  const s = live.session;
  if (!s || !live.code || s.state === "lobby") return;
  const a = currentAct(), idx = s.index;
  const n = (a.sentences || []).length;
  if (!isRandomDraw(a) || !n) return;
  const need = live.members.filter((m) => s.deals?.[idx]?.[m.uid] == null);
  if (!need.length) return;
  // 用交易：手機和 iPad 同時開著控制台，也不會派給同一位學生兩支不同的籤
  await runTransaction(db, async (tx) => {
    const ref = doc(db, "sessions", live.code);
    const snap = await tx.get(ref);
    if (!snap.exists() || snap.data().index !== idx) return;
    const cur = { ...(snap.data().deals?.[idx] || {}) };
    const counts = Array(n).fill(0);
    Object.values(cur).forEach((k) => { if (k >= 0 && k < n) counts[k]++; });
    const patch = {};
    for (const m of shuffle(live.members)) {
      if (cur[m.uid] != null) continue;
      const min = Math.min(...counts);
      const cands = counts.map((c, k) => (c === min ? k : -1)).filter((k) => k >= 0);
      const k = cands[Math.floor(Math.random() * cands.length)];
      cur[m.uid] = k; counts[k]++;
      patch[`deals.${idx}.${m.uid}`] = k;
    }
    if (Object.keys(patch).length) tx.update(ref, patch);
  });
}

// =====================================================================
// 猜句子（口頭）：老師隨機抽一張畫，匿名放大投影，再按「公布句子」
// =====================================================================
function drawSentenceOf(r) {
  return r.sentence || drawGroupsOf(currentAct())[drawGroupIndex(r, currentAct())]?.text || "";
}
async function guessShow(uid) {
  const s = live.session;
  if (!liveInfo(s).closed) return toast("先按「停止作答」，再抽畫來猜");
  const all = live.responses.filter((r) => r.drawing);
  if (!all.length) return toast("還沒有人交畫");
  const seen = s.guessed?.[s.index] || [];
  let r = uid ? all.find((x) => x.uid === uid) : null;
  if (!r) {
    let pool = all.filter((x) => !seen.includes(x.uid) && x.uid !== s.projection?.uid);
    if (!pool.length) { toast("每一張都看過了，從頭再抽"); pool = all.filter((x) => x.uid !== s.projection?.uid); }
    if (!pool.length) pool = all;
    r = pool[Math.floor(Math.random() * pool.length)];
  }
  const img = await drawingRef(r);
  const list = [...new Set([...seen, r.uid])];
  // 投影只放圖和編號；句子等按「公布句子」才寫上去（學生平板也查不到答案）
  await updateDoc(doc(db, "sessions", live.code), {
    projection: { mode: "guess", img, no: list.length, uid: r.uid, text: "", who: "" },
    [`guessed.${s.index}`]: list,
    shown: [...(s.shown || []), { page: s.index + 1, items: [{ label: `作品${list.length}`, uid: r.uid }] }].slice(-60),
  });
}
// 派選項：正確的那一句＋其他句子隨機挑 5 句，打亂順序，學生在平板上選（老師決定要不要派）
function guessPoll() {
  const s = live.session, p = s.projection || {};
  const r = live.responses.find((x) => x.uid === p.uid);
  if (!r) return toast("找不到這張畫");
  const right = drawSentenceOf(r);
  const others = [...new Set(drawGroupsOf(currentAct()).map((g) => g.text).filter((t) => t && t !== right))];
  const choices = shuffle([right, ...shuffle(others).slice(0, 5)]);
  return updateDoc(doc(db, "sessions", live.code), {
    "projection.choices": choices,
    "projection.poll": `${s.index}_${p.no}_${Date.now()}`, // 每次派選項都是新的一輪
  });
}
// 這一輪學生選了什麼
function pollVotes(p = live.session?.projection || {}) {
  return p.poll ? live.votes.filter((v) => v.poll === p.poll) : [];
}
function guessReveal() {
  const p = live.session.projection || {};
  const r = live.responses.find((x) => x.uid === p.uid);
  if (!r) return toast("找不到這張畫");
  const text = drawSentenceOf(r);
  const upd = { "projection.text": text };
  if (p.choices) {
    // 有派選項：公布時一起放上正確選項和每個選項幾人選
    const votes = pollVotes(p);
    upd["projection.answer"] = p.choices.indexOf(text);
    upd["projection.counts"] = p.choices.map((_, k) => votes.filter((v) => v.pick === k).length);
  }
  return updateDoc(doc(db, "sessions", live.code), upd);
}
// 提示：學生畫完寫的那一句（例如畫的是哪個字）。老師按了才放上大螢幕，學生平板事先查不到
function guessHint() {
  const p = live.session.projection || {};
  if (p.hint) return updateDoc(doc(db, "sessions", live.code), { "projection.hint": "" });
  const r = live.responses.find((x) => x.uid === p.uid);
  if (!r) return toast("找不到這張畫");
  if (!r.text?.trim()) return toast("這張畫沒有寫提示（畫圖頁要勾「要學生寫提示」）");
  return updateDoc(doc(db, "sessions", live.code), { "projection.hint": r.text.trim() });
}
function guessWho() {
  const p = live.session.projection || {};
  const r = live.responses.find((x) => x.uid === p.uid);
  if (!r) return toast("找不到這張畫");
  return updateDoc(doc(db, "sessions", live.code), { "projection.who": p.who ? "" : `${r.seat} 號 ${r.name}` });
}

// =====================================================================
// 畫圖題：學生的畫 → 猜句子的題目圖片、長卷
// =====================================================================
// 往前找最近的一個畫圖題
function drawPageBefore(i) {
  for (let k = i - 1; k >= 0; k--) if (live.lesson.activities[k]?.type === "draw") return k;
  return -1;
}
async function responsesOf(pageIdx) {
  if (pageIdx === live.respIndex) return live.responses;
  const qs = await getDocs(query(collection(db, "sessions", live.code, "responses"), where("index", "==", pageIdx)));
  return qs.docs.map((d) => d.data());
}
// 這張畫是第幾句（第幾組）：送出時記在 r.group；舊資料用座號推算
function drawGroupIndex(r, act) {
  if (typeof r.group === "number") return r.group;
  return isRandomDraw(act) ? -1 : groupOfSeat(act?.groups, r.seat);
}
// 這一組要用哪一張畫：老師設的「代表」，沒設就用最後交的那張
function groupDrawing(resps, pageIdx, g) {
  const act = live.lesson.activities[pageIdx];
  const cands = resps.filter((r) => r.drawing && drawGroupIndex(r, act) === g);
  if (!cands.length) return null;
  const pick = live.session.groupPick?.[pageIdx]?.[g];
  return cands.find((r) => r.uid === pick) || [...cands].sort((x, y) => (y.at?.seconds || 0) - (x.at?.seconds || 0))[0];
}
function setGroupPick(pageIdx, g, uid) {
  live.session.groupPick = { ...(live.session.groupPick || {}), [pageIdx]: { ...(live.session.groupPick?.[pageIdx] || {}), [g]: uid } };
  renderLiveBody();
  return updateDoc(doc(db, "sessions", live.code), { [`groupPick.${pageIdx}.${g}`]: uid });
}
// 學生的畫要給大螢幕、其他學生看：複製一份到 images（結束課堂時一起刪除）
// 學生的畫 → 圖片編號。不等上傳完成就回傳（以前要等兩趟網路才開始投影，學校網路慢時很明顯）。
// 同一台裝置的寫入會照順序送到資料庫，所以投影畫面收到「換畫」時，圖已經先存好了。
async function drawingRef(r) {
  const key = `${r.index}_${r.uid}`, t = r.at?.seconds || 0;
  const known = (live.session.drawRefs || {})[key];
  if (known && known.t === t) { cacheImage(known.ref, r.drawing); return known.ref; }
  const imgDoc = doc(collection(db, "images"));
  const ref = "img:" + imgDoc.id;
  cacheImage(ref, r.drawing); // 這台（常常就是鏡像投影的 iPad）馬上就有圖
  live.session.drawRefs = { ...(live.session.drawRefs || {}), [key]: { ref, t } };
  setDoc(imgDoc, { data: r.drawing, name: `畫圖題 ${r.seat} 號`, session: live.code, createdAt: serverTimestamp() })
    .catch((e) => toast("圖片上傳失敗：" + (e.code || e.message)));
  updateDoc(doc(db, "sessions", live.code), { [`drawRefs.${key}`]: { ref, t } }).catch(() => {});
  return ref;
}
// 手上已有的學生畫（這一頁的作答）先放進圖片快取：用手機遙控時，鏡像的 iPad 也不用再下載
function cacheKnownDrawings(s) {
  for (const [key, v] of Object.entries(s?.drawRefs || {})) {
    const r = live.responses.find((x) => `${x.index}_${x.uid}` === key && x.drawing);
    if (r && v?.ref) cacheImage(v.ref, r.drawing);
  }
}
// 換頁時：猜句子的題目放上那一組的畫；長卷放上各組的畫
async function addDrawContent(i, act) {
  const src = live.lesson.activities[i];
  const isGuess = src.type === "choice" && src.drawGroup > 0;
  const isScroll = src.type === "slide" && src.drawScroll;
  if (!isGuess && !isScroll) return;
  const p = drawPageBefore(i);
  if (p < 0) return toast("前面沒有畫圖題，找不到學生的畫");
  const resps = await responsesOf(p);
  const groups = drawGroupsOf(live.lesson.activities[p]);
  if (isGuess) {
    const g = src.drawGroup - 1, r = groupDrawing(resps, p, g);
    if (!r) return toast(`${groups[g]?.name || `第 ${g + 1} 組`}還沒有交圖`);
    act.image = await drawingRef(r);
  } else {
    act.scroll = await Promise.all(groups.map(async (g, k) => {
      const r = groupDrawing(resps, p, k);
      return { name: g.name || "", text: src.scrollText ? g.text || "" : "", img: r ? await drawingRef(r) : "" };
    }));
  }
}

// 長卷存成一張圖片（課堂結束後學生的畫會刪除，想留下來就先下載）
async function downloadScroll(items) {
  toast("製作長卷圖片中…");
  const W = 600, H = 420, CAP = 90, GAP = 24;
  const cv = document.createElement("canvas");
  cv.width = items.length * (W + GAP) + GAP; cv.height = H + CAP + GAP * 2;
  const c = cv.getContext("2d");
  c.fillStyle = "#f6f0e1"; c.fillRect(0, 0, cv.width, cv.height);
  for (let k = 0; k < items.length; k++) {
    const x = GAP + k * (W + GAP), it = items[k];
    c.fillStyle = "#fff"; c.fillRect(x, GAP, W, H);
    if (it.img) {
      const src = await resolveImage(it.img);
      const img = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
      if (img) c.drawImage(img, x, GAP, W, H);
    }
    c.fillStyle = "#23262b"; c.font = "bold 30px 'PingFang TC','Microsoft JhengHei',sans-serif";
    c.fillText(`${k + 1}. ${it.text || it.name}`.slice(0, 22), x + 8, GAP + H + 46);
  }
  const link = document.createElement("a");
  link.href = cv.toDataURL("image/png");
  link.download = `長卷-${new Date().toLocaleDateString("zh-TW").replace(/\//g, "-")}.png`;
  link.click();
}

// 配合題：學生每一列選的文字（存文字而不是位置，換頁回來重新打亂也不會錯）
function matchPicks(r) { return r.match || []; }
// 配合題：答對幾列（課程的 right[i] 是左邊第 i 列的正確答案）
function matchScore(r) {
  const right = currentAct().right || [];
  const picks = matchPicks(r);
  return { ok: (live.session.activity.left || []).filter((_, i) => picks[i] && picks[i] === right[i]).length, total: (live.session.activity.left || []).length };
}

// 「上課」首頁：進行中的課堂會自己更新（手機先開、iPad 後開課也看得到），
// 有課在上時最上面出現大按鈕「加入這堂課」，避免手機又開出另一堂
let liveListUnsub = null, activeSessions = [];
function stopLiveList() { if (liveListUnsub) { liveListUnsub(); liveListUnsub = null; } }
async function renderLive() {
  stopLiveList();
  const root = $("#tab-live");
  root.innerHTML = `
    <div id="active-join"></div>
    <div class="card" style="max-width:640px">
      <h2>開始上課</h2>
      ${!classes.length ? `<p class="status-bar wait">還沒有班級，請先到「班級」分頁新增。</p>` : ""}
      ${!lessons.length ? `<p class="status-bar wait">還沒有課程，請先到「課程」分頁新增。</p>` : ""}
      <label class="field"><span>班級</span><select id="st-class">${classes.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select></label>
      <label class="field"><span>課程</span><select id="st-lesson">${lessons.map((l) => `<option value="${l.id}">${esc(l.title)}（${(l.activities || []).length} 頁）</option>`).join("")}</select></label>
      <button class="btn big" id="btn-start" ${classes.length && lessons.length ? "" : "disabled"}>開始上課</button>
    </div>
    <div id="active-list"></div>`;
  $("#btn-start").onclick = startSession;
  const paint = () => {
    if (live.code || !$("#active-list")) return;
    const actives = activeSessions;
    const newest = actives[0];
    $("#active-join").innerHTML = newest ? `<div class="card join-banner" style="max-width:640px">
      <div class="muted small">現在正在上課（大螢幕顯示的是這一堂）</div>
      <div style="font-size:1.15rem;margin:4px 0 10px"><b>代碼 ${esc(newest.code)}</b>　${esc(newest.className)}・${esc(newest.lessonTitle)}</div>
      <button class="btn ok big" data-resume="${newest.code}">▶ 加入這堂課（手機當遙控器）</button>
      <p class="muted small" style="margin:8px 0 0">要控制正在上的課，按這裡就好，<b>不要再按「開始上課」</b>。</p>
    </div>` : "";
    $("#active-list").innerHTML = actives.length ? `<div class="card" style="max-width:640px"><h2>進行中的課堂（${actives.length}）</h2>
      ${actives.length > 1 ? `<p class="status-bar wait small">有 ${actives.length} 堂課同時在進行，手機和 iPad 可能控制到不同堂。用不到的請按「結束」。</p>` : ""}
      ${actives.map((s) => `<div class="list-item"><div class="grow"><b>${esc(s.code)}</b>　${esc(s.className)}・${esc(s.lessonTitle)}</div>
        <button class="btn sm" data-resume="${s.code}">繼續</button>
        <button class="btn danger sm" data-end="${s.code}">結束</button></div>`).join("")}
    </div>` : "";
    root.querySelectorAll("[data-resume]").forEach((b) => b.onclick = () => enterSession(b.dataset.resume));
    root.querySelectorAll("[data-end]").forEach((b) => b.onclick = async () => {
      if (!confirm("結束這堂課並清除作答資料？（學生的畫會先存進「作品」）")) return;
      try { await endSession(b.dataset.end); toast("課堂已結束"); }
      catch (e) { alert(e.message); }
    });
  };
  liveListUnsub = onSnapshot(query(collection(db, "sessions"), where("active", "==", true)), (qs) => {
    activeSessions = qs.docs.map((d) => d.data())
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    paint();
  }, () => {});
}

async function startSession() {
  const cls = classes.find((c) => c.id === $("#st-class").value);
  const lessonId = $("#st-lesson").value;
  if (!cls || !lessonId) return;
  if (activeSessions.length && !confirm(`現在已經有 ${activeSessions.length} 堂課在進行（代碼 ${activeSessions.map((x) => x.code).join("、")}）。\n\n如果是要用手機控制正在上的課，請按「取消」，再按上面的「加入這堂課」。\n\n確定要再開一堂新的課嗎？`)) return;
  const btn = $("#btn-start");
  btn.disabled = true; btn.textContent = "準備中…";
  try {
    // 用資料庫裡的最新版本上課（課程可能剛在別的裝置改過）
    const snap = await getDoc(doc(db, "lessons", lessonId));
    if (!snap.exists()) throw new Error("找不到這個課程");
    const lesson = { id: lessonId, ...snap.data() };
    if (!(lesson.activities || []).length) throw new Error("這個課程還沒有任何頁面");
    const code = await newCode();
    const session = {
      code, active: true, createdAt: serverTimestamp(),
      classId: cls.id, className: cls.name, lessonId: lesson.id, lessonTitle: lesson.title,
      index: 0, total: lesson.activities.length, activity: stripActivity(lesson.activities[0]),
      state: "lobby", reveal: null, picked: [],
      lock: (() => { try { return localStorage.getItem("lockOnSubmit") !== "0"; } catch (e) { return true; } })(),
      projection: { mode: "join", joined: 0 },
    };
    // 不等伺服器回應，畫面先進入上課（Firestore 會在背景完成寫入）
    setDoc(doc(db, "sessions", code), session).catch((e) => toast("建立課堂失敗：" + (e.code || e.message)));
    enterSession(code, session, lesson);
  } catch (e) {
    btn.disabled = false; btn.textContent = "開始上課";
    toast("開始上課失敗：" + (e.code || e.message));
  }
}

async function enterSession(code, presetSession, presetLesson) {
  leaveSession();
  stopLiveList();
  keepAwake(true);
  $("#tab-live").innerHTML = `<div class="card center muted">進入課堂中…</div>`;
  let session = presetSession;
  if (!session) {
    const s = await getDoc(doc(db, "sessions", code));
    if (!s.exists()) { toast("找不到課堂"); return renderLive(); }
    session = s.data();
  }
  live.code = code;
  live.session = session;
  const lessonP = presetLesson ? Promise.resolve(presetLesson)
    : getDoc(doc(db, "lessons", session.lessonId)).then((ls) => ls.exists() ? ls.data() : null);
  const rosterP = getDocs(query(collection(db, "profiles"), where("classId", "==", session.classId)));
  live.lesson = (await lessonP) || { title: session.lessonTitle, activities: [] };
  // 先把這堂課所有題目的圖片下載好，換頁時投影馬上出現
  setTimeout(() => (live.lesson.activities || []).forEach((a) => { if (a.image) resolveImage(a.image).catch(() => {}); }), 1500);
  // 名單只用來顯示還沒加入的同學姓名，不必等它
  rosterP.then((r) => { live.roster = r.docs.map((d) => ({ uid: d.id, ...d.data() }))
    // 同一座號有學生自己登記的，優先用它（老師手動加入的排後面）
    .sort((a, b) => (a.manual ? 1 : 0) - (b.manual ? 1 : 0)); renderLiveBody(); })
    .catch(() => {});
  live.roster = [];
  live.selected = [];
  renderLiveBody();
  const applySession = (d) => {
    if (!d.exists() || live.code !== code) return;
    const data = d.data();
    if (live.session && live.respIndex === data.index && JSON.stringify(data) === JSON.stringify(live.session)) return;
    live.session = data;
    if (live.respIndex !== live.session.index) subscribeResponses();
    cacheKnownDrawings(data);
    renderLiveBody();
    syncEmbed();
    scheduleDeals();
  };
  live.unsubs.push(onSnapshot(doc(db, "sessions", code), applySession));
  // 備援：iPad 鏡像投影時常常放著沒人碰，即時連線可能變慢或斷掉（手機按了、學生都換了，iPad 還沒換）。
  // 每 2.5 秒主動向資料庫問一次目前狀態，最多慢 2.5 秒。
  const poll = setInterval(() => {
    if (document.hidden || live.code !== code) return;
    getDocFromServer(doc(db, "sessions", code)).then(applySession).catch(() => {});
  }, 2500);
  live.unsubs.push(() => clearInterval(poll));
  live.unsubs.push(onSnapshot(collection(db, "sessions", code, "members"), (qs) => {
    live.members = qs.docs.map((d) => d.data());
    renderLiveBody();
    scheduleProjectionStats();
    scheduleDeals();
  }));
  subscribeVotes(code);
}

// 猜畫的選項：學生選了什麼（每人一份，記著是哪一輪）；連不上就 5 秒後再試
function subscribeVotes(code) {
  let unsub = null, stopped = false;
  const start = () => {
    if (stopped || live.code !== code) return;
    unsub = onSnapshot(collection(db, "sessions", code, "votes"), (qs) => {
      live.votes = qs.docs.map((d) => d.data());
      renderLiveBody();
    }, () => { live.votes = []; setTimeout(start, 5000); });
  };
  start();
  live.unsubs.push(() => { stopped = true; if (unsub) unsub(); });
}

function subscribeResponses() {
  if (live.unsubResp) live.unsubResp();
  live.respIndex = live.session.index;
  live.responses = [];
  live.selected = [];
  live.unsubResp = onSnapshot(
    query(collection(db, "sessions", live.code, "responses"), where("index", "==", live.respIndex)),
    (qs) => {
      live.responses = qs.docs.map((d) => d.data());
      cacheKnownDrawings(live.session);
      renderLiveBody();
      scheduleProjectionStats();
    });
}

function leaveSession() {
  keepAwake(false);
  live.unsubs.forEach((u) => u());
  live.unsubs = [];
  if (live.unsubResp) live.unsubResp();
  live.unsubResp = null;
  live.respIndex = -1;
  live.code = null; live.session = null; live.members = []; live.responses = []; live.votes = [];
  drawingEls.clear();
  clearTimeout(live.writeTimer); live.writeTimer = null;
}

// 學生的畫存進「作品集」（drawings）；同一張畫用固定的編號，重複存也不會變兩張
async function saveDrawings(code) {
  const ss = await getDoc(doc(db, "sessions", code));
  if (!ss.exists()) return 0;
  const s = ss.data();
  const qs = await getDocs(collection(db, "sessions", code, "responses"));
  const rs = qs.docs.map((d) => d.data()).filter((r) => r.drawing);
  for (let i = 0; i < rs.length; i += 15) {
    const b = writeBatch(db);
    rs.slice(i, i + 15).forEach((r) => b.set(doc(db, "drawings", `${code}_${r.index}_${r.uid}`), {
      data: r.drawing, sentence: r.sentence || "", seat: r.seat || 0, name: r.name || "",
      page: (r.index || 0) + 1, session: code, className: s.className || "", lessonTitle: s.lessonTitle || "",
      classDate: s.createdAt || serverTimestamp(), savedAt: serverTimestamp(),
    }));
    await b.commit();
  }
  return rs.length;
}

async function endSession(code) {
  // 先把學生的畫存進作品集；存不成功就不結束，免得畫被刪掉
  try { await saveDrawings(code); }
  catch (e) {
    throw new Error("學生的畫存不進作品集（" + (e.code || e.message) + "），所以這堂課先不結束，畫都還在。"
      + (e.code === "permission-denied" ? "可能是資料庫規則還沒更新，請先到 Firebase 發布新規則。" : ""));
  }
  await updateDoc(doc(db, "sessions", code), { active: false });
  // 作答資料不長期保存：結束時一併清除
  for (const sub of ["responses", "members", "votes", "images"]) {
    try {
      const qs = await getDocs(sub === "images"
        ? query(collection(db, "images"), where("session", "==", code)) // 這堂課複製出來的學生的畫
        : collection(db, "sessions", code, sub));
      for (let i = 0; i < qs.docs.length; i += 400) {
        const b = writeBatch(db);
        qs.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
        await b.commit();
      }
    } catch (e) {
      if (sub !== "votes") throw e; // 猜畫的選擇（votes）：規則還沒更新時讀不到，略過
    }
  }
  await deleteDoc(doc(db, "sessions", code));
}

// 目前這一頁在課程裡的完整資料（含答案）
function currentAct() { return live.lesson.activities[live.session.index] || {}; }

// 複選題：選對幾個、選錯幾個（answers 是正確選項的位置）
function multiScore(r) {
  const answers = currentAct().answers || [], sel = r.multi || [];
  return {
    hits: sel.filter((i) => answers.includes(i)).length,
    wrong: sel.filter((i) => !answers.includes(i)).length,
    total: answers.length,
  };
}
function isAnswerOpt(i) {
  const a = currentAct();
  return a.type === "multi" ? (a.answers || []).includes(i) : a.answer === i;
}
function multiHtml(r, showMissing = false) {
  const a = live.session.activity, sel = r.multi || [];
  let h = sel.map((i) => `<div><b>${LETTERS[i]}. ${esc(a.options[i])}</b>${safe ? "" : isAnswerOpt(i) ? " ✅" : " ❌"}</div>`).join("");
  if (showMissing && !safe) {
    const miss = (currentAct().answers || []).filter((i) => !sel.includes(i));
    if (miss.length) h += `<div class="small muted">漏選：${miss.map((i) => `${LETTERS[i]}. ${esc(a.options[i])}`).join("、")}</div>`;
  }
  return h;
}

function isCorrect(r) {
  const a = currentAct();
  if (a.type === "multi") { const sc = multiScore(r); return sc.total ? sc.hits === sc.total && sc.wrong === 0 : null; }
  if (a.type === "match") { const sc = matchScore(r); return sc.total ? sc.ok === sc.total : null; }
  if (a.type !== "choice" || a.answer == null || r.choice == null) return null;
  return r.choice === a.answer;
}

// 長條圖的數字：選擇題＝每個選項幾人；配合題＝每一列答對幾人
function chartCounts() {
  const a = live.session.activity;
  if (a.type === "match") {
    const right = currentAct().right || [];
    return (a.left || []).map((_, i) => live.responses.filter((r) => matchPicks(r)[i] === right[i]).length);
  }
  if (a.type === "multi") return (a.options || []).map((_, i) => live.responses.filter((r) => (r.multi || []).includes(i)).length);
  return (a.options || []).map((_, i) => live.responses.filter((r) => r.choice === i).length);
}

function pairsHtml(r) {
  const a = live.session.activity, right = currentAct().right || [], picks = matchPicks(r);
  return (a.left || []).map((l, i) => {
    const mark = safe ? "" : picks[i] === right[i] ? " ✅" : " ❌";
    return `<div>${esc(l)} → <b>${esc(picks[i] || "（未選）")}</b>${mark}</div>`;
  }).join("");
}

// 投影統計（長條圖、加入人數）跟著作答即時更新
function scheduleProjectionStats() {
  if (live.writeTimer) return; // 已經排好了，到時候一起更新
  live.writeTimer = setTimeout(async () => {
    live.writeTimer = null;
    const s = live.session; if (!s || !live.code) return;
    const p = s.projection || {};
    const patch = {};
    if (p.mode === "join" && p.joined !== live.members.length) patch["projection.joined"] = live.members.length;
    if (p.mode === "chart") {
      const counts = chartCounts();
      if (JSON.stringify(counts) !== JSON.stringify(p.counts) || p.answered !== live.responses.length) {
        patch["projection.counts"] = counts;
        patch["projection.answered"] = live.responses.length;
      }
    }
    if (Object.keys(patch).length) await updateDoc(doc(db, "sessions", live.code), patch).catch(() => {});
  }, 1500 + Math.random() * 1000);
}

async function setProjection(mode, opts = {}) {
  const s = live.session;
  if ((mode === "chart" || mode === "answers") && !liveInfo(s).closed) {
    return toast("停止作答後才能顯示統計或答案，避免影響學生的想法");
  }
  const proj = { mode };
  if (mode === "join") proj.joined = live.members.length;
  if (mode === "chart") {
    proj.counts = chartCounts();
    proj.answered = live.responses.length;
  }
  const patch = {};
  if (mode === "answers") {
    const named = !!opts.named;
    proj.kind = opts.kind || "picked";
    const isDraw = s.activity.type === "draw";
    const rs = live.selected.map((uid) => live.responses.find((r) => r.uid === uid)).filter(Boolean);
    const imgs = isDraw ? await Promise.all(rs.map((r) => (r.drawing ? drawingRef(r) : ""))) : [];
    proj.items = rs
      .map((r, i) => ({
        label: LETTERS[i], uid: r.uid, choice: r.choice ?? null,
        // 畫圖題只投影畫，不投影「畫的是哪個字」，免得直接說出答案
        text: isDraw ? "" : r.text || "",
        ...(isDraw ? { img: imgs[i] } : {}),
        ...(named ? { who: `${r.seat} 號 ${r.name}` } : {}),
        ...(s.activity.type === "match" ? { pairs: matchPicks(r) } : {}),
        ...(s.activity.type === "multi" ? { multi: r.multi || [] } : {}),
      }));
    if (!proj.items.length) return toast("請先點選要投影的想法");
    // 投影紀錄：只存內部編號，老師的控制台再對回是哪位同學
    patch.shown = [...(s.shown || []), { page: s.index + 1, items: proj.items.map((it) => ({ label: it.label, uid: it.uid })) }].slice(-60);
  }
  const names = { join: "加入 QR", question: "題目", chart: "統計圖", answers: "並排想法", blank: "遮蔽" };
  toast(`大螢幕已切換到：${names[mode] || mode}`);
  patch.projection = proj;
  return updateDoc(doc(db, "sessions", live.code), patch);
}

async function goTo(i) {
  const acts = live.lesson.activities;
  if (i < 0 || i >= acts.length) return;
  // 換頁時大螢幕自動顯示新題目（題目先預覽，按「開放作答」學生才看得到）
  live.selected = [];
  const act = stripActivity(acts[i]);
  try { await addDrawContent(i, act); } catch (e) { toast("讀取學生的畫失敗：" + (e.code || e.message)); }
  await updateDoc(doc(db, "sessions", live.code), {
    index: i, total: acts.length, activity: act,
    state: acts[i].type === "slide" ? "answering" : "preview",
    reveal: null, projection: { mode: "question" }, timer: null,
  });
}

// ⏱ 倒數計時：時間到自動停止作答
function setTimer(sec) {
  const timer = sec ? { endsAt: Date.now() + sec * 1000, secs: sec } : null;
  if (sec) toast(`開始倒數 ${sec / 60} 分鐘`);
  return updateDoc(doc(db, "sessions", live.code), { timer });
}
onTick(() => {
  const s = live.session;
  if (!s || !live.code || s.state !== "answering" || !s.timer?.endsAt) return;
  if (Date.now() >= s.timer.endsAt && live.autoLocked !== s.timer.endsAt) {
    live.autoLocked = s.timer.endsAt;
    setState("locked");
    toast("⏱ 時間到，已停止作答");
  }
});

function setState(state) {
  const patch = { state, timer: null };
  if (state === "revealed") {
    const a = currentAct();
    patch.reveal = { answer: a.type === "choice" && a.answer != null ? a.answer : null, explanation: a.explanation || "" };
    if (a.type === "match") patch.reveal.pairs = (a.right || []).slice(0, (a.left || []).length);
    if (a.type === "multi") patch.reveal.answers = a.answers || [];
    // 公布答案時，大螢幕自動切到題目＋正確答案（想再看統計可以再按「統計」）
    patch.projection = { mode: "question" };
  } else {
    patch.reveal = null;
    if (state === "answering") patch.projection = { mode: "question" };
  }
  return updateDoc(doc(db, "sessions", live.code), patch);
}

function toggleSelect(uid) {
  if (!live.responses.find((r) => r.uid === uid)) return toast("這位同學還沒作答");
  const i = live.selected.indexOf(uid);
  if (i >= 0) live.selected.splice(i, 1); else live.selected.push(uid);
  renderLiveBody();
}

async function randomPick(onlyWrong) {
  let pool = live.responses;
  if (onlyWrong) pool = pool.filter((r) => isCorrect(r) === false);
  if (!pool.length) return toast(onlyWrong ? "沒有答錯的同學（或這題沒有設定答案）" : "還沒有人作答");
  const picked = live.session.picked || [];
  let fresh = pool.filter((r) => !picked.includes(r.uid));
  if (!fresh.length) fresh = pool; // 大家都被抽過了，就重新開始
  const r = fresh[Math.floor(Math.random() * fresh.length)];
  await updateDoc(doc(db, "sessions", live.code), { picked: [...new Set([...picked, r.uid])] });
  answerCard(r, { title: `🎲 抽到了${onlyWrong ? "（答錯的同學）" : ""}`, again: () => randomPick(onlyWrong) });
}

// 一位同學的答案卡（只有老師看得到），可以直接投影：抽籤、點座號都用這個
function answerCard(r, { title = "", again = null } = {}) {
  const a = live.session.activity, ok = isCorrect(r);
  const closed = liveInfo(live.session).closed;
  const sel = live.selected.includes(r.uid);
  const m = modal(`<div class="center">
    ${title ? `<div class="muted">${title}</div>` : ""}
    <div style="font-size:3rem;font-weight:800;line-height:1.2">${r.seat} 號</div>
    <div style="font-size:1.4rem">${esc(r.name)}</div></div>
    <div class="card" style="margin:12px 0;box-shadow:none;border:1px solid var(--line)">
      <div class="muted small">他的答案（只有你看得到）${ok === true ? ` <span class="tag ok">對</span>` : ok === false ? ` <span class="tag bad">錯</span>` : ""}</div>
      ${r.drawing ? `<img class="thumb" src="${r.drawing}" alt="" style="width:100%;max-width:640px;height:auto;border:1px solid var(--line)">` : ""}
      ${a.type === "match" ? pairsHtml(r) : ""}${a.type === "multi" ? multiHtml(r) : ""}
      ${r.choice != null ? `<div><b>${LETTERS[r.choice]}. ${esc(a.options[r.choice])}</b></div>` : ""}
      ${r.text ? `<div style="white-space:pre-wrap">${esc(r.text)}</div>` : ""}
    </div>
    ${closed ? `<div class="ctrl-grid">
      <button class="btn" data-c="named">📺 投影他的想法（具名）</button>
      <button class="btn secondary" data-c="anon">🎭 匿名投影</button></div>`
      : `<p class="muted small">按「停止作答」後才能投影，避免影響還在作答的同學。</p>`}
    <div class="ctrl-grid" style="margin-top:8px">
      ${again ? `<button class="btn ghost" data-c="again">🎲 再抽一位</button>` : ""}
      ${closed && !again ? `<button class="btn ghost" data-c="sel">${sel ? "➖ 從多份比較中移除" : "➕ 加入多份比較"}</button>` : ""}
      <button class="btn ghost" data-c="close">關閉</button></div>
    ${again ? `<p class="muted small" style="margin-top:10px">⭐ 抽過的同學，座號旁會有星星；下次會優先抽還沒被抽過的人。</p>` : ""}`);
  const project = (named) => { m.remove(); live.selected = [r.uid]; setProjection("answers", { named, kind: "picked" }); };
  m.querySelector("[data-c=named]")?.addEventListener("click", () => project(true));
  m.querySelector("[data-c=anon]")?.addEventListener("click", () => project(false));
  m.querySelector("[data-c=again]")?.addEventListener("click", () => { m.remove(); again(); });
  m.querySelector("[data-c=sel]")?.addEventListener("click", () => { m.remove(); toggleSelect(r.uid); });
  m.querySelector("[data-c=close]").onclick = () => m.remove();
  renderLiveBody();
}

// 各選項的人：誰選了哪個選項、寫了什麼理由；點人＝答案卡（可投影），或把同一個選項的想法一起投影
function optionPeople() {
  const a = live.session.activity, closed = liveInfo(live.session).closed;
  const chose = (r, i) => a.type === "multi" ? (r.multi || []).includes(i) : r.choice === i;
  const groups = (a.options || []).map((o, i) => ({ i, o, rs: live.responses.filter((r) => chose(r, i)).sort((x, y) => x.seat - y.seat) }));
  const m = modal(`<h2>👥 各選項的人 <span class="muted small">（只有你看得到）</span></h2>
    ${!closed ? `<p class="muted small">按「停止作答」後才能投影；現在可以先看。</p>` : ""}
    ${groups.map((g) => `<div class="opt-group">
      <div class="row" style="align-items:center;margin:10px 0 4px">
        <b class="grow">${LETTERS[g.i]}. ${esc(g.o)}　<span class="muted">${g.rs.length} 人</span></b>
        ${closed && g.rs.length ? `<button class="btn secondary sm" data-optproj="${g.i}">📺 投影 ${LETTERS[g.i]} 的想法</button>` : ""}
      </div>
      ${g.rs.length ? g.rs.map((r) => `<div class="ans" data-card="${r.uid}" style="cursor:pointer">
        <div class="meta">${r.seat} 號 ${esc(r.name)}</div>${r.text ? `<div class="txt">${esc(r.text)}</div>` : `<div class="muted small">（沒有寫理由）</div>`}</div>`).join("")
      : `<p class="muted small" style="margin:0">沒有人選</p>`}</div>`).join("")}
    <p class="muted small" style="margin-top:10px">點一位同學＝看他的答案、單獨投影。「📺 投影 A 的想法」＝把選 A 的同學的理由並排投影（最多 ${ideaCount()} 份，份數在控制台的「份」選；姓名照「🏷️ 顯示姓名」）。</p>
    <button class="btn ghost" data-c="close" style="margin-top:8px">關閉</button>`);
  m.querySelectorAll("[data-card]").forEach((el) => el.onclick = () => {
    const r = live.responses.find((x) => x.uid === el.dataset.card);
    if (r) { m.remove(); answerCard(r); }
  });
  m.querySelectorAll("[data-optproj]").forEach((b) => b.onclick = () => {
    const g = groups[Number(b.dataset.optproj)];
    const withText = g.rs.filter((r) => r.text), pool = withText.length ? withText : g.rs;
    live.selected = shuffle(pool).slice(0, ideaCount()).map((r) => r.uid);
    m.remove();
    setProjection("answers", { named: ideaNamed(), kind: "picked" });
  });
  m.querySelector("[data-c=close]").onclick = () => m.remove();
}

// 點座號（不是畫圖題）：跳出他的答案卡，可以直接投影
function seatTap(seat, m) {
  const r = live.responses.find((x) => x.uid === m.uid);
  if (!r) return toast(`${seat} 號這一頁還沒作答`);
  answerCard(r);
}

// 畫圖題點座號：作答中＝在這台手機上看他的畫（不投影）；停止作答後＝把他的畫投影出來
function drawSeatTap(seat, m) {
  if (live.session?.activity?.type !== "draw") return false;
  if (!liveInfo(live.session).closed) { detail(seat); return true; }
  const r = live.responses.find((x) => x.uid === m.uid && x.drawing);
  if (!r) { toast(`${seat} 號還沒交畫`); return true; }
  guessShow(m.uid).catch((e) => toast("投影失敗：" + e.message));
  return true;
}

function detail(seat) {
  const m = live.members.find((x) => x.seat === seat);
  const r = m && live.responses.find((x) => x.uid === m.uid);
  const a = live.session.activity;
  modal(`<h2>${seat} 號 ${esc(m?.name || live.roster.find((x) => x.seat === seat)?.name || "")}</h2>
    ${!m ? `<p class="muted">還沒有加入這堂課</p>` : !r ? `<p class="muted">已加入，這一頁還沒作答</p>` : `
      ${r.drawing ? `<img class="thumb" src="${r.drawing}" alt="" style="width:100%;max-width:640px;height:auto;border:1px solid var(--line)">` : ""}
      ${a.type === "match" ? `<div style="margin-bottom:10px">${pairsHtml(r)}</div>` : ""}
      ${a.type === "multi" ? `<div style="margin-bottom:10px">${multiHtml(r, true)}</div>` : ""}
      ${r.choice != null ? `<p><b>${LETTERS[r.choice]}. ${esc(a.options[r.choice])}</b>
        ${isCorrect(r) === true ? `<span class="tag ok">對</span>` : isCorrect(r) === false ? `<span class="tag bad">錯</span>` : ""}</p>` : ""}
      ${r.text ? `<p style="white-space:pre-wrap">${esc(r.text)}</p>` : ""}`}
    <button class="btn" onclick="this.closest('.modal').remove()">關閉</button>`);
}

// ---- 上課畫面有兩種 ----
// class：上課畫面，投影出去也安全（只有題目、已交人數、座號亮燈，沒有姓名和對錯）
// private：完整控制台，有姓名、對錯、挑答案（適合手機，或大螢幕不是鏡像這台裝置時）
let liveView = (() => {
  try { return localStorage.getItem("liveView") || (window.innerWidth < 700 ? "private" : "class"); }
  catch (e) { return window.innerWidth < 700 ? "private" : "class"; }
})();
function setLiveView(v) {
  liveView = v;
  try { localStorage.setItem("liveView", v); } catch (e) { /* 忽略 */ }
  live.cvKey = null;
  renderLiveBody();
}
function askPrivateView() {
  if (window.innerWidth < 700) return setLiveView("private"); // 手機不會被投影
  const m = modal(`<h2>🔐 切到完整控制台？</h2>
    <p>完整控制台會顯示<b>學生姓名和答對答錯</b>。</p>
    <p class="status-bar bad" style="margin:10px 0">如果這台 iPad 正在投影（鏡像或 HDMI），全班都會看到。</p>
    <p class="muted small">想私下看姓名和對錯：用<b>手機</b>打開控制台最方便；或先按投影機遙控器的「凍結 / Freeze」，大螢幕會停在目前畫面，看完再解除。</p>
    <div class="ctrl-grid" style="margin-top:12px">
      <button class="btn danger" data-c="go">我知道了，切換</button>
      <button class="btn ghost" data-c="no">取消</button>
    </div>`);
  m.querySelector("[data-c=go]").onclick = () => { m.remove(); setLiveView("private"); };
  m.querySelector("[data-c=no]").onclick = () => m.remove();
}

function liveInfo(s) {
  const a = s.activity || {};
  const isQ = a.type !== "slide";
  const lobby = s.state === "lobby";
  const preview = s.state === "preview";
  const collecting = isQ && !lobby && !preview;
  const closed = collecting && (s.state === "locked" || s.state === "revealed"); // 停止作答之後才能看統計
  const stateTag = lobby ? `<span class="tag wait">等待室</span>` :
    !isQ ? `<span class="tag">投影片</span>` :
    preview ? `<span class="tag wait">預覽中・學生還看不到題目</span>` :
    s.state === "answering" ? `<span class="tag">作答中</span>` :
    s.state === "locked" ? `<span class="tag wait">已停止作答</span>` : `<span class="tag ok">已公布</span>`;
  return { a, isQ, lobby, preview, collecting, closed, stateTag };
}

// 兩種畫面共用的操作按鈕（照上課步驟只顯示下一步要按的）
function controlBarHtml(s) {
  const { isQ, lobby, preview } = liveInfo(s);
  let main = "";
  if (lobby) main = `<button class="btn ok xl" data-ctl="begin">▶ 開始第一題</button>`;
  else if (isQ && preview) main = `<button class="btn ok xl" data-ctl="open">▶ 開放作答</button>`;
  else if (isQ && s.state === "answering") main = `<button class="btn xl" data-ctl="stop">⏹ 停止作答</button>`;
  else if (isQ && s.state === "locked" && s.activity?.type === "draw") {
    // 畫圖題停筆後：抽畫來猜 → 公布句子 →（要的話）顯示作者 → 再抽一張
    const p = s.projection || {}, g = p.mode === "guess";
    main = `<button class="btn ${g ? "secondary" : "ok"} xl" data-ctl="guess">🎲 ${g ? "再抽一張" : "抽一張畫來猜"}</button>
      ${g && !p.text && !p.choices ? `<button class="btn secondary" data-ctl="guesspoll" title="不派也可以，直接口頭問">📝 派選項給大家選</button>` : ""}
      ${g && !p.text && p.choices ? `<span class="tag">📝 已選 ${pollVotes(p).length} / ${live.members.length} 人</span>` : ""}
      ${g && !p.text ? `<button class="btn ${p.hint ? "ghost" : "secondary"}" data-ctl="guesshint" title="很多人猜對就不用給">💡 ${p.hint ? "收起提示" : "給提示"}</button>` : ""}
      ${g && !p.text ? `<button class="btn ok xl" data-ctl="guessans">📖 公布句子</button>` : ""}
      ${g && p.text ? `<button class="btn ghost" data-ctl="guesswho">👤 ${p.who ? "隱藏作者" : "顯示作者"}</button>` : ""}
      <button class="btn ghost" data-ctl="reopen">重新開放作答</button>`;
  }
  else if (isQ && s.state === "locked") main = `<button class="btn ok xl" data-ctl="reveal">✅ 公布答案</button>
    <button class="btn ghost" data-ctl="reopen">重新開放作答</button>`;
  else if (isQ && s.state === "revealed") main = `<button class="btn ghost" data-ctl="unreveal">收回答案</button>`;
  const timerRow = isQ && s.state === "answering" ? `<div class="ctl-bar timer-row">
    <span class="muted small">⏱ 倒數：</span>
    ${[1, 3, 5, 10].map((m) => `<button class="btn ghost sm" data-timer="${m * 60}">${m} 分</button>`).join("")}
    ${s.timer?.endsAt ? `${timerHtml(s)}<button class="btn ghost sm" data-timer="0">取消計時</button>` : `<span class="muted small">時間到會自動停止作答</span>`}
  </div>` : "";
  return `${timerRow}<div class="ctl-bar">
    ${lobby ? "" : `<button class="btn ghost" data-ctl="prev" ${s.index === 0 ? "disabled" : ""}>◀ 上一頁</button>`}
    ${main}
    ${lobby ? "" : `<button class="btn secondary" data-ctl="next" ${s.index + 1 >= s.total ? "disabled" : ""}>下一頁 ▶</button>`}
    <span class="grow"></span>
    ${isQ || lobby ? `<button class="btn ghost sm" data-ctl="lock" title="開：學生送出後就不能改答案">🔒 送出後鎖定：${s.lock ? "開" : "關"}</button>` : ""}
  </div>`;
}

// 大螢幕要顯示什麼（平常會自動切換，這裡是手動調整）
function displayBarHtml(s) {
  const { a, isQ, closed } = liveInfo(s);
  const mode = s.projection?.mode || "question";
  const b = (m, label, enabled = true, title = "") =>
    `<button class="btn secondary sm ${mode === m ? "on" : ""}" data-proj="${m}" ${enabled ? "" : "disabled"} title="${title}">${label}</button>`;
  const chartable = ["choice", "multi", "match"].includes(a.type);
  const wait = "停止作答後才能顯示";
  const ok = closed && live.responses.length;
  const kind = mode === "answers" ? s.projection?.kind : "";
  const cnt = ideaCount();
  return `<div class="row tidy-row">
    <span class="muted small">大螢幕：</span>
    ${b("question", "📝 題目")}
    ${chartable ? b("chart", "📊 統計", closed, closed ? "" : wait) : ""}
    ${b("join", "📱 加入 QR")}
    ${b("blank", "⬛ 遮蔽")}
    ${a.scroll ? `<button class="btn secondary sm" data-ctl="dlscroll" title="課堂結束後學生的畫會刪除，想留下來先下載">⬇ 下載長卷圖片</button>` : ""}
  </div>
  ${isQ ? `<div class="row tidy-row" style="margin-top:8px">
    <span class="muted small">討論：</span>
    <button class="btn secondary sm ${kind === "ideas" ? "on" : ""}" data-ctl="ideas" ${ok ? "" : "disabled"} title="${closed ? "挑幾份答案不一樣的想法並排" : wait}">${a.type === "draw" ? "🖌 看看大家的畫" : "💬 看看大家的想法"}</button>
    ${hasAnswerKey() ? `<button class="btn secondary sm ${kind === "wrong" ? "on" : ""}" data-ctl="wrongideas" ${ok ? "" : "disabled"} title="${closed ? "只抽答錯的，一律匿名" : wait}">🎭 看看答錯的原因</button>` : ""}
    ${["choice", "multi"].includes(a.type) && !safe && (liveView === "private" || window.innerWidth < 700) ? `<button class="btn secondary sm" data-ctl="optpeople" ${live.responses.length ? "" : "disabled"} title="誰選了哪個選項、寫了什麼">👥 各選項的人</button>` : ""}
    ${liveView === "private" ? `<button class="btn secondary sm ${kind === "picked" ? "on" : ""}" data-proj="answers" ${closed && live.selected.length ? "" : "disabled"} title="${closed ? "在座位表或答案列表點選後投影" : wait}">📌 投影選取的想法（${live.selected.length}）</button>` : ""}
    <select data-opt="count" title="一次抽幾份" style="width:auto;padding:6px 8px">${[2, 3, 4].map((n) => `<option value="${n}" ${n === cnt ? "selected" : ""}>${n} 份</option>`).join("")}</select>
    <button class="btn ghost sm" data-ctl="names" title="只影響「看看大家的想法」和「投影選取的想法」；答錯的一律匿名">🏷️ 顯示姓名：${ideaNamed() ? "開" : "關"}</button>
  </div>` : ""}`;
}

function bindControls(root, s) {
  root.querySelectorAll("[data-ctl]").forEach((btn) => btn.onclick = () => {
    const c = btn.dataset.ctl;
    if (c === "begin") goTo(0);
    else if (c === "prev") goTo(s.index - 1);
    else if (c === "next") goTo(s.index + 1);
    else if (c === "open" || c === "reopen") setState("answering");
    else if (c === "stop" || c === "unreveal") setState("locked");
    else if (c === "reveal") setState("revealed");
    else if (c === "lock") toggleLock();
    else if (c === "ideas") pickIdeas("ideas");
    else if (c === "wrongideas") pickIdeas("wrong");
    else if (c === "optpeople") optionPeople();
    else if (c === "names") { setPref("ideaNamed", ideaNamed() ? "0" : "1"); live.cvKey = null; renderLiveBody(); }
    else if (c === "dlscroll") downloadScroll(s.activity.scroll || []).catch((e) => toast("下載失敗：" + e.message));
    else if (c === "guess") guessShow().catch((e) => toast("投影失敗：" + (e.code || e.message)));
    else if (c === "guesspoll") guessPoll()?.catch?.((e) => toast("派選項失敗：" + (e.code || e.message)));
    else if (c === "guessans") guessReveal();
    else if (c === "guesswho") guessWho();
    else if (c === "guesshint") guessHint()?.catch?.((e) => toast("提示失敗：" + (e.code || e.message)));
  });
  root.querySelectorAll("[data-guess]").forEach((btn) => btn.onclick = (e) => {
    e.stopPropagation();
    guessShow(btn.dataset.guess).catch((er) => toast("投影失敗：" + (er.code || er.message)));
  });
  root.querySelectorAll("[data-timer]").forEach((btn) => btn.onclick = () => setTimer(Number(btn.dataset.timer)));
  root.querySelectorAll("[data-proj]").forEach((btn) => btn.onclick = () =>
    setProjection(btn.dataset.proj, btn.dataset.proj === "answers" ? { named: ideaNamed(), kind: "picked" } : {}));
  root.querySelectorAll("[data-opt=count]").forEach((sel) => sel.onchange = () => setPref("ideaCount", sel.value));
}

function toggleLock() {
  const v = !live.session.lock;
  try { localStorage.setItem("lockOnSubmit", v ? "1" : "0"); } catch (e) { /* 忽略 */ }
  toast(v ? "已開啟：學生送出後不能修改" : "已關閉：停止作答前學生都能修改");
  return updateDoc(doc(db, "sessions", live.code), { lock: v });
}

// ---- 討論用的小設定（每台裝置各自記住）----
function getPref(k, d) { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } }
function setPref(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 忽略 */ } }
const ideaCount = () => Number(getPref("ideaCount", "3")) || 3;
const ideaNamed = () => getPref("ideaNamed", "0") === "1";

// 這一題系統能不能自己判斷對錯（簡答題、沒設答案的題目不行）
function hasAnswerKey() {
  const a = currentAct();
  return (a.type === "choice" && a.answer != null) || (a.type === "multi" && (a.answers || []).length > 0)
    || (a.type === "match" && (a.left || []).length > 0);
}

// 💬 看看大家的想法：挑答案不一樣的幾份；🎭 看看答錯的原因：只抽答錯的、每種錯法各一份，一律匿名
function pickIdeas(kind) {
  const n = ideaCount();
  const answerKey = (r) => JSON.stringify([r.choice ?? null, r.multi || null, r.match || null]);
  const fullKey = (r) => answerKey(r) + "|" + (r.text || "").trim();
  let pool = [...live.responses].sort(() => Math.random() - 0.5);
  if (kind === "wrong") {
    pool = pool.filter((r) => isCorrect(r) === false);
    if (!pool.length) return toast("這一題沒有答錯的同學 👍");
  }
  if (!pool.length) return toast("還沒有人作答");
  const keyOf = live.session.activity.type === "draw" ? (r) => String(r.group) // 畫圖題：每一組各挑一張
    : kind === "wrong" ? answerKey : fullKey;
  const seen = new Set(), pick = [];
  for (const r of pool) { if (pick.length >= n) break; if (!seen.has(keyOf(r))) { seen.add(keyOf(r)); pick.push(r.uid); } }
  for (const r of pool) { if (pick.length >= n) break; if (!pick.includes(r.uid)) pick.push(r.uid); }
  live.selected = pick;
  return setProjection("answers", { named: kind === "ideas" && ideaNamed(), kind });
}

// 大螢幕上的想法是誰的（只在完整控制台顯示）
function whoHtml(s) {
  const nameOf = (uid) => {
    const r = live.responses.find((x) => x.uid === uid) || live.members.find((x) => x.uid === uid);
    return r ? `${r.seat} 號 ${esc(r.name)}` : "（已離開）";
  };
  const okTag = (uid) => {
    const r = live.responses.find((x) => x.uid === uid);
    const ok = r ? isCorrect(r) : null;
    return ok === true ? ` <span class="tag ok">對</span>` : ok === false ? ` <span class="tag bad">錯</span>` : "";
  };
  const p = s.projection || {};
  const now = p.mode === "answers" ? p.items || [] : p.mode === "guess" && p.uid ? [{ label: `作品${p.no}`, uid: p.uid }] : [];
  const lbl = (l) => (String(l).startsWith("作品") ? esc(l) : `想法 ${esc(l)}`);
  const sentenceTag = (uid) => {
    if (p.mode !== "guess") return "";
    const r = live.responses.find((x) => x.uid === uid);
    return r && !safe ? `<div class="small muted">畫的句子：${esc(drawSentenceOf(r))}</div>` : "";
  };
  const log = (s.shown || []).slice().reverse();
  if (!now.length && !log.length) return "";
  // 派了選項：每個選項誰選了（只有老師看得到）
  let pollHtml = "";
  if (p.mode === "guess" && p.choices) {
    const votes = pollVotes(p), r = live.responses.find((x) => x.uid === p.uid);
    const right = r ? drawSentenceOf(r) : "";
    pollHtml = `<div style="margin-top:8px"><b>📝 大家選了什麼</b>（${votes.length} / ${live.members.length} 人）
      ${p.choices.map((c, k) => {
        const who = votes.filter((v) => v.pick === k);
        return `<div class="small" style="padding:3px 0">${LETTERS[k]}. ${esc(c)}${c === right && !safe ? ` <span class="tag ok">正解</span>` : ""}
          — <b>${who.length}</b> 人${who.length && !safe ? `：${who.map((v) => nameOf(v.uid)).join("、")}` : ""}</div>`;
      }).join("")}</div>`;
  }
  return `<div class="card">
    ${now.length ? `<h3>大螢幕上的${p.mode === "guess" ? "畫" : "想法"}是誰的 <span class="muted small">（只有你看得到）</span></h3>
      ${now.map((it) => `<div class="list-item" style="padding:6px 0"><b style="width:4.5em">${lbl(it.label)}</b><span class="grow">${safe ? "（鏡像安全模式中）" : nameOf(it.uid)}${okTag(it.uid)}${safe ? "" : sentenceTag(it.uid)}</span></div>`).join("")}${pollHtml}` : ""}
    ${log.length ? `<details style="margin-top:8px"><summary class="muted small" style="cursor:pointer">這堂課投影過的紀錄（${log.length} 次）</summary>
      ${log.map((g) => `<div class="small" style="padding:4px 0">第 ${g.page} 頁：${g.items.map((it) => `${lbl(it.label)}＝${safe ? "？" : nameOf(it.uid)}`).join("、")}</div>`).join("")}</details>` : ""}
  </div>`;
}

// 學生一直加入、交卷時，畫面最多每 0.25 秒更新一次（以前每來一筆就整頁重畫，手機會卡）
// 老師手指按著座號時先不要重畫，不然按到一半座號被換掉，點了沒反應
let renderQueued = false, lastRender = 0, pressing = false, pressPending = false;
document.addEventListener("pointerdown", (e) => { if (e.target.closest?.("#tab-live")) pressing = true; }, true);
const unpress = () => { if (!pressing) return; pressing = false; if (pressPending) { pressPending = false; setTimeout(renderLiveBody, 50); } };
document.addEventListener("pointerup", unpress, true);
document.addEventListener("pointercancel", unpress, true);
function renderLiveBody() {
  if (!live.code || !live.session || renderQueued) return;
  renderQueued = true;
  setTimeout(() => {
    renderQueued = false;
    if (pressing) { pressPending = true; return; }
    lastRender = Date.now();
    if (!live.code || !live.session) return;
    if (liveView === "class") renderClassView(); else { renderPrivateView(); reuseDrawings($("#tab-live")); }
  }, Math.max(0, 250 - (Date.now() - lastRender)));
}
// 學生的畫：同一張畫用同一個圖片元件，重畫畫面時不用重新載入
const drawingEls = new Map();
function reuseDrawings(root) {
  const byUid = new Map(live.responses.map((r) => [r.uid, r]));
  root.querySelectorAll("img[data-dkey]").forEach((ph) => {
    const src = byUid.get(ph.dataset.dkey)?.drawing || "";
    let c = drawingEls.get(ph.dataset.dkey);
    if (!c || c.src !== src) {
      const el = new Image(); el.alt = ""; el.src = src;
      c = { src, el }; drawingEls.set(ph.dataset.dkey, c);
    }
    ph.replaceWith(c.el);
  });
}

function seatCount() {
  return Math.max(35, ...live.members.map((m) => m.seat), ...live.roster.map((r) => r.seat));
}

// ---- 上課畫面（投影安全）----
function renderClassView() {
  const root = $("#tab-live");
  const s = live.session;
  const { collecting, stateTag, lobby } = liveInfo(s);
  // 題目區只在題目或狀態改變時重畫，學生交卷時只更新下方座號，畫面不會閃
  const key = JSON.stringify([s.index, s.state, s.projection, s.activity, s.reveal, s.timer]);
  if (live.cvKey !== key || !root.querySelector(".classview")) {
    live.cvKey = key;
    root.innerHTML = `<div class="classview">
      <div class="cv-head">
        <span class="progress">${lobby ? "等待學生加入" : `第 ${s.index + 1} / ${s.total} 頁`}</span> ${stateTag}
        <span class="muted small">代碼 <b>${esc(s.code)}</b></span>
        <span class="grow"></span>
        <button class="btn ghost sm" id="btn-qr">📱 顯示 QR Code</button>
        <button class="btn ghost sm" id="btn-embed" title="這台接投影：只顯示大螢幕畫面，用手機或另一台操作">🖥 這台當投影畫面</button>
        <button class="btn ghost sm" id="btn-private">🔐 完整控制台</button>
      </div>
      <div class="class-screen" id="cv-screen"></div>
      <div id="cv-strip"></div>
      <div id="cv-controls"></div>
      <div class="row end-row" style="justify-content:flex-end">
        <button class="btn ghost sm" id="btn-leave">離開（課堂繼續）</button>
        <button class="btn danger sm" id="btn-end">結束課堂</button>
      </div>
    </div>`;
    renderScreen($("#cv-screen"), s);
    $("#btn-qr").onclick = () => showJoinQr(s.code);
    $("#btn-embed").onclick = openEmbed;
    $("#btn-private").onclick = askPrivateView;
    bindLeaveEnd();
  }
  // 已交人數＋座號亮燈（只有座號，沒有姓名、沒有對錯）
  const answered = new Set(live.responses.map((r) => r.uid));
  const bySeat = new Map(live.members.map((m) => [m.seat, m]));
  let dots = "";
  for (let n = 1; n <= seatCount(); n++) {
    const m = bySeat.get(n);
    const cls = !m ? "" : collecting && answered.has(m.uid) ? "done" : "in";
    dots += `<span class="dot ${cls}" data-seat="${n}">${n}</span>`;
  }
  $("#cv-strip").innerHTML = `<div class="cv-strip">
    <b>${collecting ? `已交 ${live.responses.length} / ${live.members.length}` : `已加入 ${live.members.length} 人`}</b>
    <div class="dots">${dots}</div></div>`;
  // 手機（不會被投影）在上課畫面也能點座號看畫／投影畫；iPad 鏡像時不綁，避免誤觸
  if (window.innerWidth < 700) {
    $("#cv-strip").querySelectorAll(".dot[data-seat]").forEach((el) => {
      const seat = Number(el.dataset.seat);
      el.style.cursor = "pointer";
      el.onclick = () => {
        const m = bySeat.get(seat);
        if (!m) return toast(`${seat} 號還沒加入`);
        if (!drawSeatTap(seat, m)) seatTap(seat, m);
      };
    });
  }
  const ctl = $("#cv-controls");
  ctl.innerHTML = controlBarHtml(s) + `<div style="margin-top:8px">${displayBarHtml(s)}</div>`;
  bindControls(ctl, s);
}

function bindLeaveEnd() {
  $("#btn-leave").onclick = () => { leaveSession(); renderLive(); };
  $("#btn-end").onclick = async () => {
    if (!confirm("結束這堂課？學生的作答資料會一併清除（學生的畫會先存進「作品」）。")) return;
    const code = live.code;
    try { await endSession(code); }
    catch (e) { return alert(e.message); }
    leaveSession();
    toast("課堂已結束");
    renderLive();
  };
}

// ---- 完整控制台（私人：姓名、對錯、挑答案）----
function renderPrivateView() {
  const root = $("#tab-live");
  const s = live.session, act = currentAct();
  const { a, isQ, lobby, collecting, closed, stateTag } = liveInfo(s);

  // 座位表
  const bySeat = new Map(live.members.map((m) => [m.seat, m]));
  const respByUid = new Map(live.responses.map((r) => [r.uid, r]));
  let cells = "";
  const missing = [];
  for (let n = 1; n <= seatCount(); n++) {
    const m = bySeat.get(n);
    const rosterName = live.roster.find((x) => x.seat === n)?.name || "";
    let cls = "absent", name = rosterName, score = "";
    if (m) {
      name = m.name;
      const r = respByUid.get(m.uid);
      if (!collecting) cls = "";
      else if (!r) { cls = "joined"; missing.push(n); }
      else {
        const ok = isCorrect(r);
        cls = safe || ok === null ? "answered" : ok ? "correct" : "wrong";
        if (!safe && a.type === "match") {
          const sc = matchScore(r);
          if (sc.ok > 0 && sc.ok < sc.total) cls = "partial";
          score = `${sc.ok}/${sc.total}`;
        }
        if (!safe && a.type === "multi" && multiScore(r).total) {
          const sc = multiScore(r);
          if (!ok && sc.hits > 0) cls = "partial";
          score = `對${sc.hits}/${sc.total}${sc.wrong ? ` 錯${sc.wrong}` : ""}`;
        }
        if (live.selected.includes(m.uid)) cls += " selected";
        const shownItem = s.projection?.mode === "answers" && (s.projection.items || []).find((it) => it.uid === m.uid);
        if (shownItem) score = `想法 ${shownItem.label}` + (score ? `・${score}` : "");
      }
      if ((s.picked || []).includes(m.uid)) cls += " picked";
    }
    cells += `<div class="seat ${cls}" data-seat="${n}"><span class="no">${n}</span>${safe || !name ? "" : `<span class="nm">${esc(name)}</span>`}${score ? `<span class="nm">${score}</span>` : ""}</div>`;
  }

  // 答案列表
  const resps = [...live.responses].sort((x, y) => x.seat - y.seat);
  const ansList = resps.map((r) => {
    const ok = isCorrect(r);
    const sel = live.selected.indexOf(r.uid);
    return `<div class="ans ${sel >= 0 ? "selected" : ""}" data-uid="${r.uid}">
      <div class="meta">${sel >= 0 ? `<b>想法 ${LETTERS[sel]}</b>　` : ""}${safe ? "" : `${r.seat} 號 ${esc(r.name)}`}
        ${!safe && ok === true ? `<span class="tag ok">對</span>` : ""}${!safe && ok === false ? `<span class="tag bad">錯</span>` : ""}</div>
      ${a.type === "match" ? pairsHtml(r) : ""}
      ${a.type === "multi" ? multiHtml(r) : ""}
      ${r.choice != null ? `<div><b>${LETTERS[r.choice]}. ${esc(a.options[r.choice])}</b></div>` : ""}
      ${r.text ? `<div class="txt">${esc(r.text)}</div>` : ""}</div>`;
  }).join("");

  // 長條圖（只有自己看得到）
  const counts = chartCounts();
  const maxC = Math.max(1, ...counts);
  const bars = a.type === "choice" || a.type === "multi" ? `<div class="bars">${(a.options || []).map((o, i) => `
    <div class="bar-row" data-optrow="${i}" style="cursor:pointer" title="看選這個選項的人"><b>${LETTERS[i]}</b><div><div class="bar ${!safe && isAnswerOpt(i) ? "ok" : ""}" style="width:${counts[i] / maxC * 100}%"></div></div><span>${counts[i]}</span></div>`).join("")}</div>`
    : a.type === "match" && !safe ? `<div class="small muted">每一列答對人數</div><div class="bars">${(a.left || []).map((l, i) => `
    <div class="bar-row" style="grid-template-columns:5em 1fr 3em"><b>${esc(l)}</b><div><div class="bar ok" style="width:${counts[i] / Math.max(1, live.responses.length) * 100}%"></div></div><span>${counts[i]}/${live.responses.length}</span></div>`).join("")}</div>` : "";

  root.innerHTML = `
    <div class="live-head">
      <span class="progress">${lobby ? "等待學生加入" : `第 ${s.index + 1} / ${s.total} 頁`}</span> ${stateTag}
      <span class="muted">${esc(s.className)}・代碼 <b>${esc(s.code)}</b></span>
      <span class="grow"></span>
      <button class="btn ghost sm" id="btn-qr">📱 QR Code</button>
      <button class="btn ghost sm" id="btn-embed">🖥 這台當投影畫面</button>
      <button class="btn ghost sm" id="btn-classview">🖥️ 上課畫面</button>
    </div>
    <div class="card" id="pv-controls">${controlBarHtml(s)}</div>
    <div class="live">
      <div>
        <div class="card">
          <div class="row" style="margin-bottom:10px">
            <b>已加入 ${live.members.length} 人</b>
            ${collecting ? `<b>・已作答 ${live.responses.length} 人</b>` : ""}
            ${collecting && missing.length ? `<span class="muted small">未作答：${missing.join("、")}</span>` : ""}
          </div>
          <div class="seats">${cells}</div>
          <div class="legend">
            <span><i style="border-color:var(--idle);border-style:dashed"></i>未加入</span>
            ${collecting ? `<span><i style="border-color:var(--wait);background:var(--wait-soft)"></i>未作答</span>
            <span><i style="border-color:var(--accent);background:var(--accent-soft)"></i>已作答</span>
            ${safe ? "" : `<span><i style="border-color:var(--ok);background:var(--ok-soft)"></i>答對</span>
            ${["match", "multi"].includes(a.type) ? `<span><i style="border-color:var(--partial);background:var(--partial-soft)"></i>部分對</span>` : ""}
            <span><i style="border-color:var(--bad);background:var(--bad-soft)"></i>答錯</span>`}` : ""}
            <span>${a.type === "draw" ? (closed ? "點一下：投影他的畫來猜" : "點一下：看他的畫") : "點一下：看答案、投影"}｜長按：看答案｜★ 被抽過</span>
          </div>
        </div>
        <div class="card mini-q">
          ${lobby ? `<div class="muted small">第一頁預覽（學生還看不到）</div>` : ""}
          <div class="prompt">${esc(a.prompt)}</div>
          ${a.image ? `<img data-img="${esc(a.image)}" alt="" style="margin-top:8px">` : ""}
          ${(a.options || []).length ? `<div class="small" style="margin-top:8px">${a.options.map((o, i) =>
            `<span class="tag ${!safe && isAnswerOpt(i) ? "ok" : ""}" style="margin:2px">${LETTERS[i]}. ${esc(o)}</span>`).join("")}</div>` : ""}
          ${a.type === "draw" && !isRandomDraw(a) ? `<div class="small" style="margin-top:8px">${(a.groups || []).map((g) =>
            `<div>${esc(g.name)}（${esc(g.seats)} 號）${safe ? "" : `：${esc(g.text)}`}</div>`).join("")}</div>` : ""}
          ${isRandomDraw(a) ? (() => {
            const deal = s.deals?.[s.index] || {};
            const cnt = (a.sentences || []).map((_, k) => Object.values(deal).filter((v) => v === k).length);
            return `<div class="small" style="margin-top:8px"><div class="muted">🎴 已發籤 ${Object.keys(deal).length} 人（每句幾人）</div>
              ${(a.sentences || []).map((t, k) => `<div>${k + 1}. ${safe ? "（鏡像安全模式中）" : esc(t)} <b>× ${cnt[k]}</b></div>`).join("")}</div>`;
          })() : ""}
          ${a.type === "match" ? `<div class="small" style="margin-top:8px">${(a.left || []).map((l, i) =>
            `<span class="tag" style="margin:2px">${esc(l)}${safe ? "" : ` → ${esc((act.right || [])[i] || "")}`}</span>`).join("")}</div>` : ""}
        </div>
      </div>
      <div class="panel">
        ${collecting && bars ? `<div class="card"><h3>統計 <span class="muted small">（只有你看得到）</span></h3>${bars}</div>` : ""}
        ${whoHtml(s)}
        <div class="card">${displayBarHtml(s)}
          <div class="row" style="margin-top:10px"><button class="btn ghost sm" id="btn-screen-link">投影電腦網址</button></div>
        </div>
        ${collecting ? `<div class="card">
          <h3>挑答案討論 <span class="muted small">（選了 ${live.selected.length} 份）</span></h3>
          <div class="row" style="margin-bottom:10px">
            <button class="btn secondary sm" id="btn-pick">🎲 隨機抽一位</button>
            ${(a.type === "choice" && act.answer != null) || a.type === "match" || (a.type === "multi" && (act.answers || []).length) ? `<button class="btn secondary sm" id="btn-pick-wrong">🎲 從答錯的抽</button>` : ""}
            <button class="btn ghost sm" id="btn-clear-sel" ${live.selected.length ? "" : "disabled"}>清除選取</button>
          </div>
          ${a.type === "draw" ? `<p class="muted small" style="margin:0 0 8px">點一下＝選取要投影的畫｜⭐ 代表＝後面「猜句子」用這一組的哪一張（沒設就用最後交的）</p>
          <div class="answer-list">${drawListHtml(s)}</div>`
          : `<div class="answer-list">${ansList || `<p class="muted">還沒有人作答</p>`}</div>`}
        </div>` : ""}
        <div class="row end-row">
          <button class="btn ghost sm" id="btn-leave">離開（課堂繼續）</button>
          <button class="btn danger sm" id="btn-end">結束課堂</button>
        </div>
      </div>
    </div>`;
  loadImages(root);

  root.querySelectorAll(".seat[data-seat]").forEach((el) => {
    const seat = Number(el.dataset.seat);
    pressable(el, () => {
      const m = bySeat.get(seat);
      if (!m) return;
      if (drawSeatTap(seat, m)) return;
      seatTap(seat, m);
    }, () => detail(seat));
  });
  root.querySelectorAll(".ans[data-uid]").forEach((el) => el.onclick = () => toggleSelect(el.dataset.uid));
  if (!safe) root.querySelectorAll("[data-optrow]").forEach((el) => el.onclick = () => optionPeople());
  root.querySelectorAll("[data-rep]").forEach((b) => b.onclick = (e) => {
    e.stopPropagation();
    setGroupPick(s.index, Number(b.dataset.rep), b.dataset.repuid);
  });
  bindControls(root, s);
  $("#btn-qr").onclick = () => showJoinQr(s.code);
  $("#btn-classview").onclick = () => setLiveView("class");
  $("#btn-embed").onclick = openEmbed;
  $("#btn-screen-link").onclick = () => {
    const url = new URL("tv", location.href).href;
    modal(`<h2>投影電腦</h2><p>在教室電腦打開這個網址，<b>不用登入</b>，畫面會自動跟著你最新開始的課堂：</p>
      <p style="word-break:break-all"><b>${esc(url)}</b></p>
      <button class="btn" onclick="this.closest('.modal').remove()">好</button>`);
  };
  const pick = $("#btn-pick"); if (pick) pick.onclick = () => randomPick(false);
  const pw = $("#btn-pick-wrong"); if (pw) pw.onclick = () => randomPick(true);
  const cs = $("#btn-clear-sel"); if (cs) cs.onclick = () => { live.selected = []; renderLiveBody(); };
  bindLeaveEnd();
}

// 畫圖題的答案列表：依組別排，每組可以設一張「代表」
function drawListHtml(s) {
  const act = currentAct(), groups = drawGroupsOf(act);
  const closed = liveInfo(s).closed;
  const onScreen = s.projection?.mode === "guess" ? s.projection.uid : null;
  const seen = s.guessed?.[s.index] || [];
  const resps = live.responses.filter((r) => r.drawing).sort((x, y) => x.seat - y.seat);
  const secs = groups.map((g, k) => ({ name: g.name, text: g.text, k, rs: resps.filter((r) => drawGroupIndex(r, act) === k) }));
  const other = resps.filter((r) => { const k = drawGroupIndex(r, act); return k < 0 || k >= groups.length; });
  if (other.length) secs.push({ name: "沒有分組", text: "", k: -1, rs: other });
  return secs.map((sec) => {
    const rep = sec.k >= 0 ? groupDrawing(live.responses, s.index, sec.k) : null;
    return `<div class="draw-sec">
      <div class="small"><b>${esc(sec.name)}</b>${safe || !sec.text ? "" : `：${esc(sec.text)}`} <span class="muted">（${sec.rs.length} 張）</span></div>
      <div class="draw-thumbs">${sec.rs.map((r) => {
        const sel = live.selected.indexOf(r.uid), isRep = rep && rep.uid === r.uid;
        return `<div class="ans draw-ans ${sel >= 0 ? "selected" : ""}" data-uid="${r.uid}">
          <img data-dkey="${r.uid}" alt="">
          <div class="meta">${sel >= 0 ? `<b>作品 ${LETTERS[sel]}</b> ` : ""}${safe ? "" : `${r.seat} 號 ${esc(r.name)}`}${isRep ? ` <span class="tag ok">⭐ 代表</span>` : ""}
            ${onScreen === r.uid ? ` <span class="tag">📺 投影中</span>` : seen.includes(r.uid) ? ` <span class="tag wait">猜過</span>` : ""}</div>
          ${r.text && !safe ? `<div class="txt small">${esc(r.text)}</div>` : ""}
          ${closed && onScreen !== r.uid ? `<button class="btn secondary sm" data-guess="${r.uid}">📺 投影這張來猜</button>` : ""}
          ${sec.k >= 0 && !isRep ? `<button class="btn ghost sm" data-rep="${sec.k}" data-repuid="${r.uid}">⭐ 設為代表</button>` : ""}
        </div>`;
      }).join("") || `<span class="muted small">還沒有交</span>`}</div></div>`;
  }).join("");
}

// ---- 在老師的螢幕上直接秀 QR Code（沒有投影時，拿著 iPad 給學生掃）----
function showJoinQr(code) {
  const url = studentUrl(code);
  const m = modal(`<div class="center">
    <h2 style="margin-bottom:4px">掃描加入課堂</h2>
    <div class="join-qr">${qrSvg(url)}</div>
    <div class="muted small">或打開 ${esc(url.replace(/^https?:\/\//, "").replace(/\?s=.*$/, ""))} 輸入代碼</div>
    <div style="font-size:2.6rem;font-weight:800;letter-spacing:.15em;color:var(--accent)">${esc(code)}</div>
    <button class="btn" style="margin-top:8px" onclick="this.closest('.modal').remove()">關閉</button></div>`);
  return m;
}

// ---- 在 iPad 上直接顯示投影畫面（鏡像投影用）----
function openEmbed() { $("#screen-embed").classList.remove("hidden"); syncEmbed(); }
$("#btn-embed-exit").onclick = () => $("#screen-embed").classList.add("hidden");
function syncEmbed() {
  if ($("#screen-embed").classList.contains("hidden")) return;
  renderScreen($("#embed-root"), live.session);
}

// =====================================================================
// 課程
// =====================================================================
let editing = null; // { id, title, activities }

function renderLessonList() {
  stopEditWatch();
  const root = $("#tab-lessons");
  root.innerHTML = `<div class="card" style="max-width:820px">
    <div class="row" style="margin-bottom:10px"><h2 class="grow" style="margin:0">我的課程</h2>
      <button class="btn sm" id="btn-new-lesson">＋ 新增課程</button>
      <button class="btn secondary sm" id="btn-library">📚 課程庫</button>
      <button class="btn ghost sm" id="btn-import">匯入／還原</button></div>
    ${lessons.length ? lessons.map((l) => `<div class="list-item">
      <div class="grow"><b>${esc(l.title)}</b> <span class="muted small">${(l.activities || []).length} 頁</span></div>
      <button class="btn secondary sm" data-edit="${l.id}">編輯</button>
      <button class="btn ghost sm" data-backup="${l.id}">下載備份</button>
      <button class="btn ghost sm" data-copy="${l.id}">複製</button>
      <button class="btn danger sm" data-del="${l.id}">刪除</button></div>`).join("") : `<p class="muted">還沒有課程</p>`}
  </div>`;
  $("#btn-new-lesson").onclick = () => openEditor({ id: null, title: "新課程", activities: [] });
  $("#btn-import").onclick = importLesson;
  $("#btn-library").onclick = openLibrary;
  root.querySelectorAll("[data-edit]").forEach((b) => b.onclick = async () => {
    b.disabled = true; b.textContent = "讀取中…";
    try {
      const snap = await getDoc(doc(db, "lessons", b.dataset.edit));
      if (!snap.exists()) { toast("找不到這份課程，可能已被刪除"); return renderLessonList(); }
      const l = snap.data();
      openEditor({ id: snap.id, title: l.title, activities: l.activities || [], base: tsMillis(l.updatedAt) });
    } catch (e) {
      b.disabled = false; b.textContent = "編輯";
      toast("讀取失敗：" + (e.code || e.message));
    }
  });
  // 備份、複製都用資料庫裡的最新版本
  const fresh = async (id) => { const snap = await getDoc(doc(db, "lessons", id)); return snap.exists() ? snap.data() : null; };
  root.querySelectorAll("[data-backup]").forEach((b) => b.onclick = async () => {
    const l = await fresh(b.dataset.backup);
    if (l) downloadBackup(l); else toast("找不到這份課程");
  });
  root.querySelectorAll("[data-copy]").forEach((b) => b.onclick = async () => {
    const l = await fresh(b.dataset.copy);
    if (!l) return toast("找不到這份課程");
    await addDoc(collection(db, "lessons"), { title: l.title + "（複本）", activities: l.activities || [], updatedAt: serverTimestamp() });
    await reloadData(); renderLessonList();
  });
  root.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
    const l = lessons.find((x) => x.id === b.dataset.del);
    if (!confirm(`刪除「${l.title}」？`)) return;
    await deleteDoc(doc(db, "lessons", l.id));
    await reloadData(); renderLessonList();
  });
}

// 備份檔把圖片一起包進去（data: 網址），還原時不怕原本的圖片被刪掉
async function downloadBackup(l) {
  toast("準備備份中…");
  const activities = await Promise.all((l.activities || []).map(async (a) =>
    a.image && a.image.startsWith("img:") ? { ...a, image: await resolveImage(a.image) } : a));
  const blob = new Blob([JSON.stringify({ title: l.title, activities }, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `${l.title}｜系統備份.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

async function importData(data) {
  if (!Array.isArray(data.activities)) throw new Error("缺少 activities");
  const acts = data.activities;
  if (acts.some((a) => a.image && a.image.startsWith("data:"))) {
    toast("還原圖片中…");
    for (const a of acts) {
      if (a.image && a.image.startsWith("data:")) a.image = await uploadImage(await (await fetch(a.image)).blob());
    }
  }
  openEditor({ id: null, title: data.title || "匯入的課程", activities: acts });
  toast("已匯入，確認後記得按「儲存」");
}

// 課程庫：Claude 產生的課程放在 lessons/ 資料夾，列在 lessons/index.json
async function openLibrary() {
  const m = modal(`<h2>從課程庫匯入</h2><div id="lib-list" class="muted">載入中…</div>
    <button class="btn ghost" style="margin-top:12px" id="lib-close">關閉</button>`);
  $("#lib-close", m).onclick = () => m.remove();
  try {
    const list = await fetch("lessons/index.json", { cache: "no-store" }).then((r) => r.json());
    $("#lib-list", m).innerHTML = list.map((l, i) => `<div class="list-item">
      <div class="grow"><b>${esc(l.title)}</b><div class="small muted">${esc(l.note || "")}</div></div>
      <button class="btn sm" data-lib="${i}">匯入</button></div>`).join("") || "課程庫是空的";
    m.querySelectorAll("[data-lib]").forEach((b) => b.onclick = async () => {
      const data = await fetch("lessons/" + list[b.dataset.lib].file, { cache: "no-store" }).then((r) => r.json());
      m.remove();
      importData(data).catch((e) => toast("匯入失敗：" + e.message));
    });
  } catch (e) { $("#lib-list", m).textContent = "讀取課程庫失敗：" + e.message; }
}

function importLesson() {
  const m = modal(`<h2>匯入課程</h2>
    <p class="muted small">選擇備份檔（例如從雲端硬碟下載的「系統備份.json」）：</p>
    <input type="file" accept=".json,application/json" id="imp-file">
    <p class="muted small" style="margin-top:14px">或把 Claude 給你的課程內容整段貼進來：</p>
    <textarea id="imp-text" style="min-height:180px;font-family:monospace;font-size:.85rem"></textarea>
    <div class="row" style="margin-top:10px"><button class="btn" id="imp-ok">匯入</button>
    <button class="btn ghost" id="imp-cancel">取消</button></div>`);
  $("#imp-cancel", m).onclick = () => m.remove();
  $("#imp-file", m).onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      m.remove();
      importData(data).catch((err) => toast("匯入失敗：" + err.message));
    } catch (err) { toast("檔案格式不正確：" + err.message); }
  };
  $("#imp-ok", m).onclick = () => {
    try {
      const data = JSON.parse($("#imp-text", m).value);
      m.remove();
      importData(data).catch((e) => toast("匯入失敗：" + e.message));
    } catch (e) { toast("格式不正確：" + e.message); }
  };
}

// ---- 防止互相覆蓋：記住打開時的版本，別處改了就提醒 ----
let editWatch = null;
const tsMillis = (ts) => (ts && ts.toMillis ? ts.toMillis() : 0);

function stopEditWatch() { if (editWatch) { editWatch(); editWatch = null; } }

// 比較內容用：欄位順序不同也視為相同
function stableStr(v) {
  if (Array.isArray(v)) return `[${v.map(stableStr).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableStr(v[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
const contentOf = (d) => ({ title: d.title, activities: d.activities || [] });

function openEditor(lesson) {
  stopEditWatch();
  editing = lesson;
  renderEditor();
  if (!lesson.id) return;
  editWatch = onSnapshot(doc(db, "lessons", lesson.id), (snap) => {
    if (editing !== lesson || lesson.saving || snap.metadata.hasPendingWrites) return;
    let changed = !snap.exists() || tsMillis(snap.data().updatedAt) !== lesson.base;
    // 是自己剛存的內容（時間戳晚一步才到），就當成新的基準，不算別人改的
    if (changed && snap.exists() && lesson.lastSaved && stableStr(contentOf(snap.data())) === lesson.lastSaved) {
      lesson.base = tsMillis(snap.data().updatedAt);
      changed = false;
    }
    if (changed !== !!lesson.changedElsewhere) {
      lesson.changedElsewhere = changed;
      const bar = $("#ed-conflict");
      if (bar) bar.classList.toggle("hidden", !changed);
    }
  });
}

// 儲存時發現衝突：讓老師決定
function askConflict() {
  return new Promise((resolve) => {
    const m = modal(`<h2>⚠️ 這份課程在別的地方被修改過</h2>
      <p>你打開編輯之後，這份課程被另一台裝置（或 Claude）改過了。</p>
      <p class="muted small">如果直接儲存，另一邊的修改會被你現在的版本蓋掉。</p>
      <div class="ctrl-grid" style="margin-top:12px">
        <button class="btn" data-c="reload">載入最新版</button>
        <button class="btn danger" data-c="force">仍然儲存</button>
      </div>
      <button class="btn ghost" style="margin-top:8px;width:100%" data-c="cancel">取消</button>
      <p class="muted small" style="margin-top:10px">建議：先按「取消」，把你這次改的地方記下來，再按「載入最新版」重新修改。</p>`);
    m.querySelectorAll("[data-c]").forEach((b) => b.onclick = () => { m.remove(); resolve(b.dataset.c); });
  });
}

const TYPE_NAMES = { slide: "投影片（只展示）", choice: "選擇題", multi: "複選題", match: "配合題", text: "簡答題", draw: "畫圖題（畫句子）" };

// 畫圖題的分組：一行一組「組名｜座號｜句子」
function parseGroups(text) {
  return String(text || "").split("\n").map((line) => line.trim()).filter(Boolean).map((line, k) => {
    const p = line.split(/[｜|]/).map((x) => x.trim());
    return p.length >= 3 ? { name: p[0], seats: p[1], text: p.slice(2).join("｜") }
      : { name: `第${k + 1}組`, seats: p.length === 2 ? p[0] : "", text: p[p.length - 1] };
  });
}
const groupsText = (groups) => (groups || []).map((g) => `${g.name}｜${g.seats}｜${g.text}`).join("\n");

// 在畫圖題後面產生「猜句子」的選擇題：每組一題，順序打亂（不會照座位順序猜出答案）
function makeGuessPages(drawAct) {
  const groups = drawGroupsOf(drawAct);
  return shuffle(groups.map((g, k) => k)).map((k, n) => ({
    type: "choice", prompt: `🖌 作品 ${n + 1}：這張畫的是課文的哪一句？`,
    options: groups.map((g) => g.text), answer: k, askReason: true,
    reasonLabel: "你是看到圖上的什麼，對到句子裡的哪個字？",
    explanation: `這是${groups[k].name}的作品。`, drawGroup: k + 1, image: "",
  }));
}

function renderEditor() {
  const root = $("#tab-lessons");
  const L = editing;
  root.innerHTML = `<div style="max-width:820px">
    <div class="card">
      <div class="row"><button class="btn ghost sm" id="ed-back">← 返回</button><span class="grow"></span>
        <button class="btn secondary sm" id="ed-export">匯出 JSON</button>
        <button class="btn sm" id="ed-save">儲存</button></div>
      <label class="field" style="margin-top:12px"><span>課程名稱</span><input type="text" id="ed-title" value="${esc(L.title)}"></label>
      <div id="ed-conflict" class="status-bar bad ${L.changedElsewhere ? "" : "hidden"}">⚠️ 這份課程剛剛在別的地方被修改了。按「儲存」前請先確認，避免蓋掉對方的修改。</div>
    </div>
    <div id="ed-acts">${L.activities.map((a, i) => actEditor(a, i)).join("")}</div>
    <div class="card row">
      <span class="muted">新增一頁：</span>
      <button class="btn secondary sm" data-add="slide">＋ 投影片</button>
      <button class="btn secondary sm" data-add="choice">＋ 選擇題</button>
      <button class="btn secondary sm" data-add="multi">＋ 複選題</button>
      <button class="btn secondary sm" data-add="match">＋ 配合題</button>
      <button class="btn secondary sm" data-add="text">＋ 簡答題</button>
      <button class="btn secondary sm" data-add="draw">＋ 畫圖題</button>
    </div></div>`;
  loadImages(root);

  $("#ed-title").oninput = (e) => { L.title = e.target.value; };
  $("#ed-back").onclick = () => { if (confirm("離開編輯？沒儲存的修改會不見。")) { stopEditWatch(); editing = null; renderLessonList(); } };
  $("#ed-save").onclick = saveLesson;
  $("#ed-export").onclick = () => {
    modal(`<h2>課程 JSON</h2><textarea style="min-height:300px;font-family:monospace;font-size:.8rem">${esc(JSON.stringify({ title: L.title, activities: L.activities }, null, 2))}</textarea>
      <button class="btn" style="margin-top:10px" onclick="this.closest('.modal').remove()">關閉</button>`);
  };
  root.querySelectorAll("[data-add]").forEach((b) => b.onclick = () => {
    const t = b.dataset.add;
    L.activities.push(t === "choice"
      ? { type: "choice", prompt: "", options: ["", "", "", ""], answer: null, askReason: true, explanation: "" }
      : t === "match" ? { type: "match", prompt: "", left: [], right: [], askReason: false, explanation: "" }
      : t === "multi" ? { type: "multi", prompt: "", options: ["", "", "", "", "", ""], answers: [], askReason: true, explanation: "" }
      : t === "text" ? { type: "text", prompt: "", explanation: "" }
      : t === "draw" ? { type: "draw", deal: "random", prompt: "依照你抽到的句子畫出來。圖上不能寫課文的字！", sentences: [], groups: [], askReason: true, reasonLabel: "", explanation: "" }
      : { type: "slide", prompt: "" });
    renderEditor();
    window.scrollTo(0, document.body.scrollHeight);
  });

  root.querySelectorAll(".act").forEach((el) => {
    const i = Number(el.dataset.i), a = L.activities[i];
    el.querySelectorAll("[data-f]").forEach((inp) => {
      const f = inp.dataset.f;
      const ev = inp.tagName === "SELECT" || inp.type === "checkbox" ? "change" : "input";
      inp.addEventListener(ev, () => {
        if (f === "options") a.options = inp.value.split("\n");
        else if (f === "left" || f === "right") a[f] = inp.value.split("\n");
        else if (f === "answer") a.answer = inp.value === "" ? null : Number(inp.value);
        else if (inp.type === "checkbox") a[f] = inp.checked;
        else if (f === "groups") a.groups = parseGroups(inp.value);
        else if (f === "sentences") a.sentences = inp.value.split("\n");
        else if (f === "deal") { a.deal = inp.value; if (!a.sentences) a.sentences = []; if (!a.groups) a.groups = []; renderEditor(); }
        else if (f === "drawGroup") a.drawGroup = Number(inp.value) > 0 ? Number(inp.value) : null;
        else if (f === "type") {
          a.type = inp.value;
          if (a.type === "choice" && !a.options) a.options = ["", "", "", ""];
          if (a.type === "match" && !a.left) { a.left = []; a.right = []; }
          if (a.type === "multi") { if (!a.options) a.options = ["", "", "", "", "", ""]; if (!a.answers) a.answers = []; }
          if (a.type === "draw" && !a.groups && !a.sentences) { a.deal = "random"; a.sentences = []; a.groups = []; a.askReason = true; }
          renderEditor();
        }
        else a[f] = inp.value;
        if (f === "options") {
          // 選項改了，答案下拉選單跟著更新
          const sel = el.querySelector("[data-f=answer]");
          if (sel) sel.innerHTML = answerOptions(a);
          const boxes = el.querySelector(".multi-answers");
          if (boxes) boxes.innerHTML = multiAnswerBoxes(a);
        }
      });
    });
    el.addEventListener("change", (e) => {
      if (!e.target.matches("[data-ans]")) return;
      a.answers = [...el.querySelectorAll("[data-ans]:checked")].map((x) => Number(x.dataset.ans));
    });
    el.querySelector("[data-act=up]").onclick = () => { if (i > 0) { [L.activities[i - 1], L.activities[i]] = [L.activities[i], L.activities[i - 1]]; renderEditor(); } };
    el.querySelector("[data-act=down]").onclick = () => { if (i < L.activities.length - 1) { [L.activities[i + 1], L.activities[i]] = [L.activities[i], L.activities[i + 1]]; renderEditor(); } };
    el.querySelector("[data-act=del]").onclick = () => { if (confirm(`刪除第 ${i + 1} 頁？`)) { L.activities.splice(i, 1); renderEditor(); } };
    el.querySelector("[data-act=dup]").onclick = () => { L.activities.splice(i + 1, 0, JSON.parse(JSON.stringify(a))); renderEditor(); };
    el.querySelector("[data-act=img]").onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      toast("圖片上傳中…");
      try { a.image = await uploadImage(file); toast("圖片已上傳"); renderEditor(); }
      catch (err) { toast("上傳失敗：" + err.message); }
    };
    const gg = el.querySelector("[data-act=genguess]");
    if (gg) gg.onclick = () => {
      const n = drawGroupsOf({ ...a, sentences: (a.sentences || []).map((x) => x.trim()).filter(Boolean) }).length;
      if (!n) return toast(isRandomDraw(a) ? "請先填好句子" : "請先填好分組");
      if (!confirm(`在第 ${i + 1} 頁後面新增 ${n} 頁「猜句子」選擇題？`)) return;
      L.activities.splice(i + 1, 0, ...makeGuessPages({ ...a, sentences: (a.sentences || []).map((x) => x.trim()).filter(Boolean) }));
      renderEditor();
      toast(`已新增 ${n} 頁，記得按「儲存」`);
    };
    const rm = el.querySelector("[data-act=rmimg]");
    if (rm) rm.onclick = () => { a.image = ""; renderEditor(); };
  });
}

function multiAnswerBoxes(a) {
  return (a.options || []).map((o, k) => o.trim() ? `<label class="row" style="gap:6px;margin:2px 10px 2px 0">
    <input type="checkbox" data-ans="${k}" ${(a.answers || []).includes(k) ? "checked" : ""} style="width:22px;height:22px">${LETTERS[k]}. ${esc(o)}</label>` : "").join("");
}

function answerOptions(a) {
  return `<option value="">（不設定，開放討論）</option>` +
    (a.options || []).map((o, k) => `<option value="${k}" ${a.answer === k ? "selected" : ""}>${LETTERS[k]}. ${esc(o)}</option>`).join("");
}

function actEditor(a, i) {
  return `<div class="act card" data-i="${i}">
    <div class="act-head">
      <span class="num">${i + 1}</span>
      <select data-f="type" style="width:auto">${Object.entries(TYPE_NAMES).map(([k, v]) => `<option value="${k}" ${a.type === k ? "selected" : ""}>${v}</option>`).join("")}</select>
      <span class="grow"></span>
      <button class="btn ghost sm" data-act="up">↑</button>
      <button class="btn ghost sm" data-act="down">↓</button>
      <button class="btn ghost sm" data-act="dup">複製</button>
      <button class="btn danger sm" data-act="del">刪除</button>
    </div>
    <label class="field"><span>${a.type === "slide" ? "標題／文字" : "題目"}</span><textarea data-f="prompt" style="min-height:70px">${esc(a.prompt)}</textarea></label>
    <div class="field">
      <span class="muted small">圖片</span>
      ${a.image ? `<img class="thumb" data-img="${esc(a.image)}" alt=""><button class="btn ghost sm" data-act="rmimg">移除圖片</button>` : ""}
      <div class="row" style="margin-top:6px"><input type="file" accept="image/*" data-act="img"></div>
      <input type="url" data-f="image" placeholder="或貼上圖片網址" value="${a.image && !a.image.startsWith("img:") ? esc(a.image) : ""}" style="margin-top:6px">
    </div>
    ${a.type === "choice" ? `
      <label class="field"><span>選項（一行一個）</span><textarea data-f="options" style="min-height:100px">${esc((a.options || []).join("\n"))}</textarea></label>
      <label class="field"><span>正確答案</span><select data-f="answer">${answerOptions(a)}</select></label>
      <label class="row" style="margin-bottom:10px"><input type="checkbox" data-f="askReason" ${a.askReason ? "checked" : ""} style="width:22px;height:22px">要學生寫理由</label>
      ${a.askReason ? `<label class="field"><span>理由欄的提示（可留空）</span><input type="text" data-f="reasonLabel" value="${esc(a.reasonLabel || "")}" placeholder="你是怎麼判斷的？"></label>` : ""}` : ""}
    ${a.type === "multi" ? `
      <label class="field"><span>選項（一行一個，最多 10 個）</span><textarea data-f="options" style="min-height:140px">${esc((a.options || []).join("\n"))}</textarea></label>
      <div class="field"><span class="muted small">正確答案（可以勾很多個）</span><div class="row multi-answers">${multiAnswerBoxes(a)}</div></div>
      <label class="row" style="margin-bottom:10px"><input type="checkbox" data-f="askReason" ${a.askReason ? "checked" : ""} style="width:22px;height:22px">要學生寫理由</label>
      ${a.askReason ? `<label class="field"><span>理由欄的提示（可留空）</span><input type="text" data-f="reasonLabel" value="${esc(a.reasonLabel || "")}" placeholder="你是怎麼判斷的？"></label>` : ""}` : ""}
    ${a.type === "match" ? `
      <div class="row" style="align-items:flex-start">
        <label class="field grow"><span>左欄（一行一個）</span><textarea data-f="left" style="min-height:120px">${esc((a.left || []).join("\n"))}</textarea></label>
        <label class="field grow"><span>右欄：同一行＝正確配對，多出來的行是干擾項</span><textarea data-f="right" style="min-height:120px">${esc((a.right || []).join("\n"))}</textarea></label>
      </div>
      <p class="muted small" style="margin-top:-6px">學生看到的右欄順序會自動打亂。</p>
      <label class="row" style="margin-bottom:10px"><input type="checkbox" data-f="askReason" ${a.askReason ? "checked" : ""} style="width:22px;height:22px">要學生寫理由</label>
      ${a.askReason ? `<label class="field"><span>理由欄的提示（可留空）</span><input type="text" data-f="reasonLabel" value="${esc(a.reasonLabel || "")}" placeholder="你是怎麼記住的？"></label>` : ""}` : ""}
    ${a.type === "draw" ? `
      <label class="field"><span>派送方式</span><select data-f="deal">
        <option value="random" ${isRandomDraw(a) ? "selected" : ""}>🎴 每人抽籤（隨機派句子，每句人數平均）</option>
        <option value="group" ${isRandomDraw(a) ? "" : "selected"}>依座號分組（每組一句）</option></select></label>
      ${isRandomDraw(a) ? `
      <label class="field"><span>籤筒裡的句子（一行一句）</span><textarea data-f="sentences" style="min-height:200px">${esc((a.sentences || []).join("\n"))}</textarea></label>
      <p class="muted small" style="margin-top:-6px">學生按「抽籤」才翻開自己的句子，只有自己看得到。晚到的學生，系統會補派給人數最少的句子。</p>` : `
      <label class="field"><span>分組（一行一組：組名｜座號｜句子）</span><textarea data-f="groups" style="min-height:160px">${esc(groupsText(a.groups))}</textarea></label>
      <p class="muted small" style="margin-top:-6px">例：第1排｜1-5｜風煙俱淨，天山共色　（座號可以寫 1-5，或 1,3,5）。每個學生的平板只會看到自己那一組的句子。</p>`}
      <label class="row" style="margin-bottom:10px"><input type="checkbox" data-f="askReason" ${a.askReason ? "checked" : ""} style="width:22px;height:22px">要學生寫提示（例如畫的是哪個字；猜畫時老師按「💡 給提示」才投影）</label>
      ${a.askReason ? `<label class="field"><span>提示欄的說明（可留空）</span><input type="text" data-f="reasonLabel" value="${esc(a.reasonLabel || "")}" placeholder="給猜的同學一點提示（例如你畫的是哪個字）"></label>` : ""}
      <button class="btn secondary sm" data-act="genguess" style="margin-bottom:12px">＋ 在這一頁後面產生「猜句子」題目（每組一題，順序打亂）</button>` : ""}
    ${a.type === "choice" ? `<label class="field"><span>🖌 題目圖片改用學生的畫：前面畫圖題的第幾組（例如 3＝第三組；不用就空白）</span>
      <input type="number" min="1" data-f="drawGroup" value="${a.drawGroup || ""}" style="max-width:8em"></label>` : ""}
    ${a.type === "slide" ? `<label class="row" style="margin-bottom:6px"><input type="checkbox" data-f="drawScroll" ${a.drawScroll ? "checked" : ""} style="width:22px;height:22px">🖼 長卷：依順序顯示前面畫圖題每一組的畫</label>
      <label class="row" style="margin-bottom:10px"><input type="checkbox" data-f="scrollText" ${a.scrollText ? "checked" : ""} style="width:22px;height:22px">長卷下面顯示句子（猜完再用）</label>` : ""}
    ${a.type !== "slide" ? `<label class="field"><span>公布答案時的說明（可留空）</span><textarea data-f="explanation" style="min-height:60px">${esc(a.explanation || "")}</textarea></label>` : ""}
  </div>`;
}

async function saveLesson() {
  const L = editing;
  const acts = L.activities.map((a) => {
    const o = { type: a.type, prompt: a.prompt || "", image: a.image || "" };
    if (a.type === "choice") {
      o.options = (a.options || []).map((x) => x.trim()).filter((x) => x !== "");
      o.answer = a.answer != null && a.answer < o.options.length ? a.answer : null;
      o.askReason = !!a.askReason;
      o.reasonLabel = a.reasonLabel || "";
    }
    if (a.type === "multi") {
      // 去掉空白選項時，正確答案的位置要跟著調整
      const kept = (a.options || []).map((x, k) => ({ x: x.trim(), k })).filter((o2) => o2.x).slice(0, 10);
      o.options = kept.map((o2) => o2.x);
      o.answers = kept.map((o2, n) => ((a.answers || []).includes(o2.k) ? n : -1)).filter((n) => n >= 0);
      o.askReason = !!a.askReason;
      o.reasonLabel = a.reasonLabel || "";
    }
    if (a.type === "draw" && isRandomDraw(a)) {
      o.deal = "random";
      o.sentences = (a.sentences || []).map((x) => x.trim()).filter(Boolean);
      o.askReason = !!a.askReason;
      o.reasonLabel = a.reasonLabel || "";
    } else if (a.type === "draw") {
      o.groups = (a.groups || []).filter((g) => g.text).map((g) => ({ name: g.name || "", seats: g.seats || "", text: g.text }));
      o.askReason = !!a.askReason;
      o.reasonLabel = a.reasonLabel || "";
    }
    if (a.type === "choice" && a.drawGroup > 0) o.drawGroup = a.drawGroup;
    if (a.type === "slide" && a.drawScroll) { o.drawScroll = true; o.scrollText = !!a.scrollText; }
    if (a.type === "match") {
      o.left = (a.left || []).map((x) => x.trim()).filter(Boolean);
      o.right = (a.right || []).map((x) => x.trim()).filter(Boolean);
      o.askReason = !!a.askReason;
      o.reasonLabel = a.reasonLabel || "";
    }
    if (a.type !== "slide") o.explanation = a.explanation || "";
    return o;
  });
  const data = { title: L.title || "未命名課程", activities: acts, updatedAt: serverTimestamp() };
  try {
    if (L.id) {
      const latest = await getDoc(doc(db, "lessons", L.id));
      if (latest.exists() && tsMillis(latest.data().updatedAt) !== L.base) {
        const choice = await askConflict();
        if (choice === "cancel") return;
        if (choice === "reload") {
          const l = latest.data();
          openEditor({ id: L.id, title: l.title, activities: l.activities || [], base: tsMillis(l.updatedAt) });
          return toast("已載入最新版");
        }
      }
      L.saving = true;
      await setDoc(doc(db, "lessons", L.id), data);
    } else {
      L.saving = true;
      const r = await addDoc(collection(db, "lessons"), data);
      L.id = r.id;
    }
    // 記住剛存好的版本，之後別處再改才會提醒
    L.lastSaved = stableStr(contentOf(data));
    const saved = await getDoc(doc(db, "lessons", L.id));
    L.base = tsMillis(saved.data()?.updatedAt);
    L.saving = false;
    L.changedElsewhere = false;
    $("#ed-conflict")?.classList.add("hidden");
    if (!editWatch) openEditor(L);
    await reloadData();
    toast("已儲存 ✓");
  } catch (e) { L.saving = false; toast("儲存失敗：" + (e.code || e.message)); }
}

// =====================================================================
// 班級
// =====================================================================
// =====================================================================
// 作品集：結束課堂時存下來的學生的畫（只有老師看得到），可以下載、刪除
// =====================================================================
async function renderGallery() {
  const root = $("#tab-gallery");
  root.innerHTML = `<div class="card center muted">載入作品中…</div>`;
  let docs;
  try { docs = (await getDocs(collection(db, "drawings"))).docs.map((d) => ({ id: d.id, ...d.data() })); }
  catch (e) {
    root.innerHTML = `<div class="card" style="max-width:820px"><h2>🖼 作品</h2>
      <p class="status-bar bad">讀不到作品集（${esc(e.code || e.message)}）。${e.code === "permission-denied" ? "可能是資料庫規則還沒更新：請到 Firebase 主控台 → Firestore → 規則，貼上新規則後按「發布」。" : ""}</p></div>`;
    return;
  }
  // 依「哪一堂課」分組，新的在上面
  const groups = new Map();
  for (const d of docs) {
    if (!groups.has(d.session)) groups.set(d.session, []);
    groups.get(d.session).push(d);
  }
  const ms = (t) => (t?.seconds ? t.seconds * 1000 : 0);
  const list = [...groups.values()].map((items) => ({ items: items.sort((x, y) => x.page - y.page || x.seat - y.seat), first: items[0] }))
    .sort((x, y) => ms(y.first.classDate) - ms(x.first.classDate));
  const day = (t) => (ms(t) ? new Date(ms(t)).toLocaleDateString("zh-TW") : "");
  root.innerHTML = `<div style="max-width:1100px">
    <div class="card"><h2 style="margin:0 0 6px">🖼 作品</h2>
      <p class="muted small" style="margin:0">按「結束課堂」時，學生的畫會自動存到這裡，只有老師看得到。點圖可以放大；不要的可以刪除（刪了就救不回來）。目前共 ${docs.length} 張。</p>
      ${safe ? `<p class="status-bar wait">鏡像安全模式開著：不顯示姓名</p>` : ""}</div>
    ${list.length ? list.map((g) => `<div class="card">
      <div class="row" style="margin-bottom:8px">
        <h3 class="grow" style="margin:0">${esc(day(g.first.classDate))} ${esc(g.first.className)}・${esc(g.first.lessonTitle)} <span class="muted small">（${g.items.length} 張）</span></h3>
        <button class="btn danger sm" data-delsess="${esc(g.first.session)}">🗑 刪除這堂全部</button>
      </div>
      <div class="gallery">${g.items.map((d) => `<div class="gal-item">
        <img src="${d.data}" alt="" data-zoom>
        <div class="small"><b>${esc(d.sentence || `第 ${d.page} 頁`)}</b></div>
        <div class="small muted">${safe ? "" : `${d.seat} 號 ${esc(d.name)}`}</div>
        <div class="row" style="gap:6px;margin-top:4px">
          <button class="btn ghost sm" data-dl="${esc(d.id)}">⬇ 下載</button>
          <button class="btn ghost sm" data-del="${esc(d.id)}">🗑</button></div>
      </div>`).join("")}</div></div>`).join("") : `<div class="card muted">還沒有作品。上課有畫圖題時，按「結束課堂」就會存到這裡。</div>`}
  </div>`;
  const byId = new Map(docs.map((d) => [d.id, d]));
  root.querySelectorAll("img[data-zoom]").forEach((img) => img.onclick = () => showImage(img.src));
  root.querySelectorAll("[data-dl]").forEach((b) => b.onclick = () => {
    const d = byId.get(b.dataset.dl);
    const a = document.createElement("a");
    a.href = d.data;
    a.download = `${day(d.classDate).replace(/\//g, "-")}_${d.className}_${safe ? "" : `${d.seat}號_`}${(d.sentence || "畫").slice(0, 8)}.jpg`.replace(/[\\/:*?"<>|，；]/g, "");
    a.click();
  });
  root.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
    const d = byId.get(b.dataset.del);
    if (!confirm(`刪除這張畫？（${d.sentence || ""}）\n刪除後就救不回來了。`)) return;
    try { await deleteDoc(doc(db, "drawings", d.id)); toast("已刪除"); renderGallery(); }
    catch (e) { toast("刪除失敗：" + (e.code || e.message)); }
  });
  root.querySelectorAll("[data-delsess]").forEach((b) => b.onclick = async () => {
    const items = groups.get(b.dataset.delsess) || [];
    if (!confirm(`刪除這堂課的全部 ${items.length} 張畫？\n刪除後就救不回來了。想留的請先下載。`)) return;
    try {
      for (let i = 0; i < items.length; i += 400) {
        const bt = writeBatch(db);
        items.slice(i, i + 400).forEach((d) => bt.delete(doc(db, "drawings", d.id)));
        await bt.commit();
      }
      toast(`已刪除 ${items.length} 張`); renderGallery();
    } catch (e) { toast("刪除失敗：" + (e.code || e.message)); }
  });
}

// 班級名單：老師手動加入的學生（還沒用平板登記過），文件 ID 固定成 m_班級_座號，同一座號再加一次就是改名字
let openClassId = null;
const manualId = (classId, seat) => `m_${classId}_${seat}`;
function parseStudents(text) {
  const out = [], bad = [];
  text.split(/\n/).map((l) => l.trim()).filter(Boolean).forEach((l) => {
    const m = l.match(/^(\d{1,2})\s*(?:號)?[\s,，、.．\t]*(.+)$/);
    const seat = m ? parseInt(m[1], 10) : NaN, name = m ? m[2].trim() : "";
    if (seat >= 1 && seat <= 60 && name && name.length <= 20) out.push({ seat, name });
    else bad.push(l);
  });
  return { out, bad };
}
async function addManualStudents(c, list) {
  const b = writeBatch(db);
  list.forEach(({ seat, name }) => b.set(doc(db, "profiles", manualId(c.id, seat)), {
    classId: c.id, className: c.name, seat, name, email: "", manual: true, updatedAt: serverTimestamp(),
  }));
  await b.commit();
}

async function renderClasses() {
  const root = $("#tab-classes");
  const ps = await getDocs(collection(db, "profiles"));
  const profiles = ps.docs.map((d) => ({ uid: d.id, ...d.data() }));
  root.innerHTML = `<div class="card" style="max-width:820px">
    <h2>班級</h2>
    <div class="row" style="margin-bottom:12px"><input type="text" id="cls-name" placeholder="例如：九年二班" class="grow" style="width:auto">
      <button class="btn" id="cls-add">新增班級</button></div>
    ${classes.map((c) => {
      const list = profiles.filter((p) => p.classId === c.id).sort((a, b) => a.seat - b.seat);
      return `<details class="list-item" style="display:block" data-cls="${c.id}" ${openClassId === c.id ? "open" : ""}>
        <summary class="row" style="cursor:pointer"><b class="grow">${esc(c.name)}</b><span class="muted">${list.length} 位學生</span>
          <button class="btn danger sm" data-delcls="${c.id}">刪除班級</button></summary>
        <div style="margin-top:8px">${list.map((p) => `<div class="row small" style="padding:4px 0">
          <span style="width:3em">${p.seat} 號</span><span class="grow">${esc(p.name)} <span class="muted">${p.manual ? "（老師手動加入）" : esc(p.email || "（座號登入）")}</span></span>
          <button class="btn ghost sm" data-delp="${p.uid}">移除</button></div>`).join("") || `<p class="muted small">還沒有學生登記</p>`}</div>
        <div class="row" style="margin-top:10px;gap:6px;flex-wrap:wrap">
          <span class="small muted">手動加入：</span>
          <input type="number" min="1" max="60" placeholder="座號" data-mseat="${c.id}" style="width:5.5em">
          <input type="text" maxlength="20" placeholder="姓名" data-mname="${c.id}" class="grow" style="width:auto;min-width:8em">
          <button class="btn sm" data-madd="${c.id}">＋ 加入</button>
        </div>
        <details style="margin-top:6px"><summary class="small muted" style="cursor:pointer">一次加入很多位（貼上名單）</summary>
          <p class="small muted" style="margin:6px 0">一行一位，座號在前、姓名在後，例如「1 王小明」。可以從 Excel 或 Google 試算表直接複製兩欄貼上。同一個座號已經有手動加入的，會改成新的姓名。</p>
          <textarea data-mbulk="${c.id}" style="min-height:140px" placeholder="1 王小明&#10;2 李小華"></textarea>
          <button class="btn sm" data-mbulkadd="${c.id}" style="margin-top:6px">全部加入</button>
        </details>
      </details>`;
    }).join("") || `<p class="muted">還沒有班級</p>`}
  </div>
  <div class="card" style="max-width:820px">
    <h2>新學年</h2>
    <p class="muted">清除所有學生的登記資料（班級、座號、姓名）。學生下次登入時會重新填寫。課程不會被刪除。</p>
    <button class="btn danger" id="btn-reset-year">清除所有學生資料（${profiles.length} 筆）</button>
  </div>`;
  $("#cls-add").onclick = async () => {
    const name = $("#cls-name").value.trim();
    if (!name) return;
    await addDoc(collection(db, "classes"), { name, createdAt: serverTimestamp() });
    await reloadData(); renderClasses();
  };
  root.querySelectorAll("[data-delcls]").forEach((b) => b.onclick = async (e) => {
    e.preventDefault();
    const c = classes.find((x) => x.id === b.dataset.delcls);
    if (!confirm(`刪除班級「${c.name}」？（學生資料保留，可用「新學年」清除）`)) return;
    await deleteDoc(doc(db, "classes", c.id));
    await reloadData(); renderClasses();
  });
  root.querySelectorAll("details[data-cls]").forEach((d) => d.addEventListener("toggle", () => {
    if (d.open) openClassId = d.dataset.cls; else if (openClassId === d.dataset.cls) openClassId = null;
  }));
  const saveManual = async (c, list, btn) => {
    const taken = list.filter(({ seat }) => profiles.some((p) => p.classId === c.id && p.seat === seat && !p.manual));
    if (taken.length && !confirm(`${taken.map((t) => `${t.seat} 號`).join("、")}已經有學生自己登記了，還要再手動加入嗎？\n（座位表會以學生自己登記的為準）`)) return false;
    btn.disabled = true;
    try {
      await addManualStudents(c, list);
      openClassId = c.id;
      toast(`已加入 ${list.length} 位學生`);
      renderClasses();
      return true;
    } catch (e) {
      btn.disabled = false;
      toast("加入失敗：" + (e.code === "permission-denied" ? "Firebase 的安全規則還沒更新（見說明）" : (e.code || e.message)));
      return false;
    }
  };
  root.querySelectorAll("[data-madd]").forEach((b) => b.onclick = () => {
    const c = classes.find((x) => x.id === b.dataset.madd);
    const seat = parseInt($(`[data-mseat="${c.id}"]`, root).value, 10);
    const name = $(`[data-mname="${c.id}"]`, root).value.trim();
    if (!(seat >= 1 && seat <= 60)) return toast("座號請填 1～60");
    if (!name) return toast("請填姓名");
    saveManual(c, [{ seat, name }], b);
  });
  root.querySelectorAll("[data-mbulkadd]").forEach((b) => b.onclick = () => {
    const c = classes.find((x) => x.id === b.dataset.mbulkadd);
    const { out, bad } = parseStudents($(`[data-mbulk="${c.id}"]`, root).value);
    if (!out.length) return toast("沒有讀到名單，請一行一位，例如「1 王小明」");
    const seats = new Set(out.map((x) => x.seat));
    if (seats.size !== out.length) return toast("名單裡有重複的座號，請檢查");
    if (bad.length && !confirm(`這幾行看不懂，會略過：\n${bad.slice(0, 8).join("\n")}${bad.length > 8 ? "\n…" : ""}\n\n其他 ${out.length} 位要加入嗎？`)) return;
    saveManual(c, out, b);
  });
  root.querySelectorAll("[data-delp]").forEach((b) => b.onclick = async () => {
    if (!confirm("移除這位學生的登記資料？")) return;
    await deleteDoc(doc(db, "profiles", b.dataset.delp)); renderClasses();
  });
  $("#btn-reset-year").onclick = async () => {
    if (!profiles.length) return;
    if (prompt(`確定要清除 ${profiles.length} 筆學生資料？請輸入「清除」確認`) !== "清除") return;
    for (let i = 0; i < ps.docs.length; i += 400) {
      const b = writeBatch(db);
      ps.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
      await b.commit();
    }
    toast("已清除"); renderClasses();
  };
}
