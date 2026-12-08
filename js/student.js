// 學生端
import {
  auth, db, doc, getDoc, getDocFromServer, setDoc, collection, getDocs, onSnapshot, serverTimestamp,
  onAuthStateChanged, signOut, signInGoogle, signInSeat, resolveImage, esc, $, LETTERS,
  timerHtml, isRandomDraw, drawTaskOf, watchVersion, keepAwake,
} from "./firebase.js";
import { createPad } from "./draw.js";
import { ALLOW_SEAT_LOGIN } from "./config.js";
import { initTextSize } from "./textsize.js";

initTextSize("student", document.getElementById("textsize-mount"), { baseWidth: 1000, min: 1.15 });

const views = ["v-loading", "v-login", "v-profile", "v-code", "v-activity"];
function show(id) { views.forEach((v) => $("#" + v).classList.toggle("hidden", v !== id)); }
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2200);
}
function err(el, msg) { el.textContent = msg; el.classList.toggle("hidden", !msg); }

let user = null;
let profile = null;
let code = (new URLSearchParams(location.search).get("s") || localStorage.getItem("lastCode") || "").toUpperCase();
let unsubSession = null;
let session = null;
let renderKey = "";
let lastHint = "";
let lastShown = "";
let mine = null;     // 我這一題已送出的答案
let drawUnlocked = false; // 畫圖題送出後，學生按了「解除，再修改」
let draft = { choice: null, text: "" };
let pad = null;      // 畫圖題的畫板（換頁才重新建立，畫面重畫時接回去）

// 有新版本：不在作答中（或已經送出）才重新整理，免得畫到一半的畫不見
let newVersion = false;
const safeToReload = () => !session || session.state !== "answering" || (!!mine && !(pad && pad.changed));
watchVersion(() => { newVersion = true; if (safeToReload()) location.reload(); return true; });
// 平板睡著又醒來：馬上重新讀一次課堂，不用等自動重新連線
// 備援：平板放著沒碰時，即時連線可能變慢或斷掉（老師換頁了，有的平板沒換）。
// 超過 10 秒沒收到更新，就主動向資料庫問一次；醒來、網路恢復時也馬上問。
let lastSnap = 0;
async function recheck() {
  if (document.hidden || !code || !unsubSession) return;
  const d = await getDocFromServer(doc(db, "sessions", code)).catch(() => null);
  if (!d || !d.exists() || !d.data().active) return;
  if (JSON.stringify(d.data()) === JSON.stringify(session)) return;
  session = d.data(); onSession();
}
document.addEventListener("visibilitychange", recheck);
window.addEventListener("online", recheck);
setInterval(() => { if (Date.now() - lastSnap > 9000) recheck(); }, 10000);

if (ALLOW_SEAT_LOGIN) $("#seat-login").classList.remove("hidden");

// ---- 登入 ----
$("#btn-google").onclick = async () => {
  err($("#login-err"), "");
  try { await signInGoogle(); }
  catch (e) { err($("#login-err"), "登入失敗：" + (e.code || e.message) + "。可以改用座號進入。"); }
};
$("#btn-seat").onclick = async () => {
  try { await signInSeat(); }
  catch (e) { err($("#login-err"), "進入失敗：" + (e.code || e.message)); }
};
$("#btn-logout").onclick = async () => {
  if (unsubSession) unsubSession();
  await signOut(auth);
};
$("#btn-edit").onclick = () => openProfile();

onAuthStateChanged(auth, async (u) => {
  user = u;
  if (!u) { $("#topbar").classList.add("hidden"); show("v-login"); return; }
  show("v-loading");
  const snap = await getDoc(doc(db, "profiles", u.uid));
  profile = snap.exists() ? snap.data() : null;
  if (!profile || !profile.classId) return openProfile();
  afterProfile();
});

// ---- 基本資料 ----
async function openProfile() {
  show("v-profile");
  err($("#pf-err"), "");
  const sel = $("#pf-class");
  sel.innerHTML = `<option value="">載入中…</option>`;
  const qs = await getDocs(collection(db, "classes"));
  const classes = qs.docs.map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.name || "").localeCompare(b.name || "", "zh-Hant"));
  if (!classes.length) {
    sel.innerHTML = `<option value="">（老師還沒建立班級）</option>`;
  } else {
    sel.innerHTML = `<option value="">請選擇班級</option>` +
      classes.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join("");
  }
  if (profile) {
    sel.value = profile.classId || "";
    $("#pf-seat").value = profile.seat || "";
    $("#pf-name").value = profile.name || "";
  } else if (user?.displayName) {
    $("#pf-name").value = user.displayName;
  }
}

$("#btn-save-profile").onclick = async () => {
  const sel = $("#pf-class");
  const classId = sel.value;
  const seat = parseInt($("#pf-seat").value, 10);
  const name = $("#pf-name").value.trim();
  if (!classId) return err($("#pf-err"), "請選擇班級");
  if (!(seat >= 1 && seat <= 35)) return err($("#pf-err"), "座號請填 1～35");
  if (!name) return err($("#pf-err"), "請填姓名");
  profile = {
    classId, className: sel.options[sel.selectedIndex].text, seat, name,
    email: user.email || "", updatedAt: serverTimestamp(),
  };
  try {
    await setDoc(doc(db, "profiles", user.uid), profile);
    afterProfile();
  } catch (e) { err($("#pf-err"), "儲存失敗：" + (e.code || e.message)); }
};

function afterProfile() {
  $("#topbar").classList.remove("hidden");
  $("#who").textContent = `${profile.className} ${profile.seat} 號 ${profile.name}`;
  if (code) join(code); else { show("v-code"); }
}

// ---- 加入課堂 ----
$("#btn-join").onclick = () => join($("#code-input").value.trim().toUpperCase());
$("#code-input").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#btn-join").click(); });

async function join(c) {
  err($("#code-err"), "");
  if (!c) { show("v-code"); return; }
  show("v-loading");
  const snap = await getDoc(doc(db, "sessions", c)).catch(() => null);
  if (!snap || !snap.exists() || !snap.data().active) {
    localStorage.removeItem("lastCode"); code = "";
    show("v-code"); $("#code-input").value = c;
    return err($("#code-err"), "找不到這個課堂，請確認代碼，或等老師開始上課。");
  }
  const s = snap.data();
  if (s.classId !== profile.classId) {
    show("v-code"); $("#code-input").value = c;
    return err($("#code-err"), `這是「${s.className}」的課堂，你的班級是「${profile.className}」。如果班級填錯，請按上方「修改資料」。`);
  }
  code = c;
  localStorage.setItem("lastCode", c);
  history.replaceState(null, "", `?s=${c}`);
  await setDoc(doc(db, "sessions", c, "members", user.uid), {
    uid: user.uid, seat: profile.seat, name: profile.name, joinedAt: serverTimestamp(),
  });
  if (unsubSession) unsubSession();
  renderKey = "";
  keepAwake(true);
  unsubSession = onSnapshot(doc(db, "sessions", c), (d) => {
    lastSnap = Date.now();
    session = d.data();
    if (!session || !session.active) {
      unsubSession(); unsubSession = null; localStorage.removeItem("lastCode"); code = "";
      $("#act-card").innerHTML = `<h2>這堂課已經結束 👋</h2><p class="muted">謝謝參與！</p>`;
      show("v-activity");
      return;
    }
    onSession();
  });
}

async function onSession() {
  const s = session;
  if (newVersion && safeToReload()) return location.reload();
  // 抽籤畫圖：只有「我拿到哪一句」改變才要重畫（別人拿到籤不用）
  const myDeal = s.deals?.[s.index]?.[user.uid] ?? null;
  const key = `${s.index}|${s.state}|${JSON.stringify(s.reveal || null)}|${JSON.stringify(s.activity || null)}|${JSON.stringify(s.projection ? { ...s.projection, joined: null } : null)}|${myDeal}`;
  if (key === renderKey) return;
  const indexChanged = !renderKey || renderKey.split("|")[0] !== String(s.index);
  renderKey = key;
  if (indexChanged) {
    mine = null; draft = { choice: null, text: "", match: [], multi: [] }; drawUnlocked = false;
    pad = null;
    const r = await getDoc(doc(db, "sessions", code, "responses", `${user.uid}_${s.index}`)).catch(() => null);
    if (r && r.exists()) {
      mine = r.data();
      draft = { choice: mine.choice ?? null, text: mine.text || "", match: mine.match || [], multi: mine.multi || [] };
    }
    // 有還沒送出的畫（例如解除後改到一半重新整理）：直接接著改
    if (s.activity?.type === "draw" && s.state === "answering" && mine && readDraft(s.index)) drawUnlocked = true;
  }
  render();
  show("v-activity");
  loadMyVote(s.projection?.poll);
  // 老師剛給提示：捲到提示那裡（學生自己的畫在上面，提示可能在畫面外）
  const hint = s.projection?.mode === "guess" && !s.projection.text ? s.projection.hint || "" : "";
  if (hint && hint !== lastHint) document.querySelector(".guess-hint")?.scrollIntoView({ behavior: "smooth", block: "center" });
  lastHint = hint;
  // 老師投影了同學的答案：捲到「大螢幕」那一塊
  const shownKey = s.projection?.mode === "answers" ? JSON.stringify((s.projection.items || []).map((x) => x.uid)) : "";
  if (shownKey && shownKey !== lastShown && !indexChanged) document.querySelector(".shared")?.scrollIntoView({ behavior: "smooth", block: "center" });
  lastShown = shownKey;
}

// 畫圖自動暫存在這台平板（重新整理、平板當掉、更新版本時畫不會不見；送出後刪掉）
const draftKey = (index) => `drawDraft:${code}:${index}:${user?.uid || ""}`;
function saveDraft(k, p) {
  if (!p || !p.changed) return;
  const url = p.snapshot();
  try {
    // 只留這一堂課的暫存，舊的清掉，避免占滿平板空間
    Object.keys(localStorage).filter((x) => x.startsWith("drawDraft:") && !x.startsWith(`drawDraft:${code}:`)).forEach((x) => localStorage.removeItem(x));
    localStorage.setItem(k, url);
  } catch (e) { /* 空間不夠就算了 */ }
}
function readDraft(index) { try { return localStorage.getItem(draftKey(index)); } catch (e) { return null; } }
function clearDraft(index) { try { localStorage.removeItem(draftKey(index)); } catch (e) { /* 忽略 */ } }

// 配對題：答案的數量夠（每一格配一個不同的答案）就不能重複選
const matchOneToOne = (a) => (a.choices || []).length >= (a.left || []).length;

// ---- 作答畫面 ----
function render() {
  const s = session, a = s.activity || {};
  const card = $("#act-card");
  const open = s.state === "answering";
  // 老師開了「送出後鎖定」：送出之後就不能再改
  // 畫圖題例外（老師 2026-12-08 決定）：送出後先鎖住，學生按「解除，再修改」就能接著畫，直到老師停止作答
  const drawPage = a.type === "draw";
  const frozen = drawPage ? !!mine && !drawUnlocked : !!s.lock && !!mine;
  const editable = open && !frozen;
  const revealed = s.state === "revealed";
  const ans = revealed ? s.reveal?.answer : null;
  const hasOptions = a.type === "choice" && (a.options || []).length;
  const isMatch = a.type === "match";
  const isMulti = a.type === "multi" && (a.options || []).length;
  const correctSet = revealed ? s.reveal?.answers || [] : [];
  const isDraw = a.type === "draw";
  const needText = a.type === "text" || ((a.type === "choice" || isMatch || a.type === "multi" || isDraw) && a.askReason);

  let html = `<div class="row"><span class="muted small grow">第 ${s.index + 1} / ${s.total} 頁</span>${timerHtml(s)}</div>
    <div class="prompt">${esc(a.prompt)}</div>
    ${a.image ? `<div class="q-image"><img data-img="${esc(a.image)}" alt=""></div>` : ""}`;

  if (s.state === "lobby") {
    card.innerHTML = `<div class="center" style="padding:20px 0">
      <div style="font-size:3rem">✅</div>
      <h2>已加入課堂</h2>
      <p style="font-size:1.2rem"><b>${esc(profile.className)} ${profile.seat} 號 ${esc(profile.name)}</b></p>
      <p class="muted">等老師開始，題目會自動出現 👀</p></div>`;
    return;
  }
  if (s.state === "preview") {
    card.innerHTML = `<div class="muted small">第 ${s.index + 1} / ${s.total} 頁</div>
      <div class="center" style="padding:24px 0">
      <div style="font-size:3rem">👀</div>
      <h2>請看大螢幕</h2>
      <p class="muted">老師說明完，就會開放作答</p></div>`;
    return;
  }

  if (a.type === "slide") {
    html += `<div class="status-bar info">請看老師的投影 👀</div>`;
    card.innerHTML = html;
    loadImages(card);
    return;
  }

  if (isDraw) {
    const task = drawTaskOf(a, s, user.uid, profile.seat);
    if (isRandomDraw(a)) {
      // 抽籤：還沒畫過、也還沒翻開籤的人，先看到一張籤，點了才翻開
      if (!task) {
        html += `<div class="status-bar wait">🎴 老師正在發籤，請稍等…</div>`;
        card.innerHTML = html + sharedHtml(s);
        loadImages(card);
        return;
      }
      if (!mine && !lotOpened() && !revealed) {
        html += `<div class="lot-wrap"><button class="lot" id="btn-lot" ${open ? "" : "disabled"}>
          <span class="lot-icon">🎴</span><span class="lot-label">${open ? "點我抽籤" : "老師已停止作答"}</span></button>
          <div class="muted small center">抽到的句子只有你看得到，不要給別人看喔 🤫</div></div>`;
        card.innerHTML = html + sharedHtml(s);
        loadImages(card);
        const lb = $("#btn-lot");
        if (lb && open) lb.onclick = () => { setLotOpened(); justOpened = true; render(); };
        return;
      }
      html += `<div class="draw-task ${justOpened ? "flip-in" : ""}"><div class="small">你抽到的句子：</div><div class="draw-text">${esc(task.text)}</div>
        <div class="muted small">照這一句畫出來。圖上不能寫課文的字！</div></div>`;
      justOpened = false;
    } else {
      html += task
        ? `<div class="draw-task"><div class="small">你是 <b>${esc(task.name)}</b>，你們要畫的句子：</div><div class="draw-text">${esc(task.text)}</div></div>`
        : `<div class="status-bar wait">老師沒有把 ${profile.seat} 號分到任何一組，請問老師要畫哪一句</div>`;
    }
    html += `<div id="pad-mount"></div>`;
  }
  if (hasOptions) {
    html += `<div class="options">${a.options.map((o, i) => {
      let cls = draft.choice === i ? "selected" : "";
      if (revealed && ans === i) cls = "correct";
      else if (revealed && draft.choice === i && ans != null) cls = "wrong";
      return `<button class="opt ${cls}" data-i="${i}" ${editable ? "" : "disabled"}><span class="letter">${LETTERS[i]}</span>${esc(o)}</button>`;
    }).join("")}</div>`;
  }
  if (isMulti) {
    html += `<div class="muted small" style="margin-top:10px">可以選很多個，點一下選取，再點一下取消</div>
      <div class="options">${a.options.map((o, i) => {
      const on = draft.multi.includes(i);
      let cls = on ? "selected" : "";
      if (revealed && correctSet.length) cls = correctSet.includes(i) ? "correct" : on ? "wrong" : "";
      const tag = revealed && correctSet.includes(i) && !on ? `<span class="small" style="margin-left:auto">漏選</span>` : "";
      return `<button class="opt ${cls}" data-mi="${i}" ${editable ? "" : "disabled"}><span class="letter">${on ? "✓" : LETTERS[i]}</span>${esc(o)}${tag}</button>`;
    }).join("")}</div>`;
  }
  if (isMatch) {
    const pairs = revealed ? s.reveal?.pairs || [] : [];
    html += `<div class="card" style="padding:6px 14px;margin:14px 0">${(a.left || []).map((l, i) => {
      const pick = draft.match[i] || "";
      const st = revealed && pairs[i] ? (pick === pairs[i] ? "ok" : "bad") : "";
      return `<div class="match-row ${st}"><span class="l">${esc(l)}</span>
        <select data-m="${i}" ${editable ? "" : "disabled"}><option value="">請選擇…</option>
          ${(a.choices || []).map((c) => { const used = matchOneToOne(a) && c !== pick && draft.match.some((x, j) => j !== i && x === c);
            return `<option value="${esc(c)}" ${c === pick ? "selected" : ""} ${used ? "disabled" : ""}>${esc(c)}${used ? "（已選）" : ""}</option>`; }).join("")}</select>
        ${st === "bad" ? `<span class="fix">正確：${esc(pairs[i])}</span>` : ""}</div>`;
    }).join("")}</div>`;
  }
  if (needText) {
    const label = a.type === "text" ? "你的答案" : (a.reasonLabel || (isDraw ? "給猜的同學一點提示（例如你畫的是哪個字）" : "你是怎麼判斷的？"));
    html += `<label class="field"><span>${esc(label)}</span>
      <textarea id="ans-text" ${editable ? "" : "disabled"} placeholder="寫下你的想法…">${esc(draft.text)}</textarea></label>`;
  }

  if (open && frozen && drawPage) {
    html += `<div class="status-bar ok">✓ 已送出！老師停止作答前，還可以修改</div>
      <button class="btn secondary big" id="btn-unlock" style="margin-top:8px">✏️ 解除，再修改</button>`;
  } else if (open && frozen) {
    html += `<div class="status-bar ok">✓ 已送出！答案已鎖定，等老師停止作答</div>`;
  } else if (open && drawPage) {
    html += `<button class="btn big" id="btn-submit">${mine ? "更新我的畫" : "送出"}</button>`;
    html += mine ? `<div class="muted small center" style="margin-top:6px">改好了記得再按「更新我的畫」，沒按的話老師看到的還是上一次送出的</div>`
         : `<div class="muted small center" style="margin-top:6px">送出後，老師停止作答前都可以按「解除」再修改</div>`;
  } else if (open) {
    html += `<button class="btn big" id="btn-submit">${mine ? "更新答案" : "送出"}</button>`;
    html += s.lock ? `<div class="muted small center" style="margin-top:6px">送出後就不能修改，請想清楚再送出</div>`
         : mine ? `<div class="status-bar ok">✓ 已送出，老師停止作答前都可以修改</div>` : "";
  } else if (!revealed) {
    html += mine ? `<div class="status-bar wait">老師已停止作答，等待討論</div>`
                 : `<div class="status-bar bad">老師已停止作答（你這題沒有送出）</div>`;
  } else {
    if (hasOptions && ans != null) {
      html += mine?.choice === ans ? `<div class="status-bar ok">🎉 答對了！</div>`
            : `<div class="status-bar bad">正確答案是 ${LETTERS[ans]}. ${esc(a.options[ans])}</div>`;
    } else if (isMulti && correctSet.length) {
      const sel = mine?.multi || [];
      const hits = sel.filter((i) => correctSet.includes(i)).length, wrong = sel.length - hits;
      html += hits === correctSet.length && !wrong ? `<div class="status-bar ok">🎉 全部選對了！</div>`
            : `<div class="status-bar bad">選對 ${hits} / ${correctSet.length} 個${wrong ? `，多選了 ${wrong} 個` : ""}（綠色是正確答案）</div>`;
    } else if (isMatch && (s.reveal?.pairs || []).length) {
      const pairs = s.reveal.pairs, ok = pairs.filter((p, i) => (mine?.match || [])[i] === p).length;
      html += ok === pairs.length ? `<div class="status-bar ok">🎉 全部配對正確！</div>`
            : `<div class="status-bar bad">答對 ${ok} / ${pairs.length} 組，紅色的是要訂正的</div>`;
    } else {
      html += `<div class="status-bar info">老師公布答案了</div>`;
    }
    if (s.reveal?.explanation) html += `<div class="explain">${esc(s.reveal.explanation)}</div>`;
  }

  html += sharedHtml(s);
  card.innerHTML = html;
  loadImages(card);
  if (isDraw) {
    if (!pad) {
      pad = createPad();
      // 還沒送出的畫（自動暫存在這台平板）優先接回來；沒有才用已送出的畫當底圖
      const dk = draftKey(s.index), saved = open ? readDraft(s.index) : null;
      if (saved) pad.setBackground(saved).then(() => { pad.changed = true; });
      else if (mine?.drawing) pad.setBackground(mine.drawing);
      let saveTimer = null;
      pad.onChange = () => {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => saveDraft(dk, pad), 1200);
      };
    }
    pad.setEnabled(editable);
    $("#pad-mount").appendChild(pad.el);
  }

  card.querySelectorAll(".opt[data-i]").forEach((b) => b.onclick = () => {
    draft.choice = Number(b.dataset.i);
    card.querySelectorAll(".opt[data-i]").forEach((x) => x.classList.toggle("selected", x === b));
  });
  card.querySelectorAll("[data-mi]").forEach((b) => b.onclick = () => {
    const i = Number(b.dataset.mi);
    draft.multi = draft.multi.includes(i) ? draft.multi.filter((x) => x !== i) : [...draft.multi, i].sort((x, y) => x - y);
    const on = draft.multi.includes(i);
    b.classList.toggle("selected", on);
    b.querySelector(".letter").textContent = on ? "✓" : LETTERS[i];
  });
  card.querySelectorAll("select[data-m]").forEach((sel) => sel.onchange = () => {
    draft.match[Number(sel.dataset.m)] = sel.value;
    // 一對一配對：選過的答案在其他格變灰色「（已選）」，不能重複選
    if (matchOneToOne(a)) card.querySelectorAll("select[data-m]").forEach((o) => {
      const j = Number(o.dataset.m);
      [...o.options].forEach((op) => {
        if (!op.value) return;
        const used = op.value !== draft.match[j] && draft.match.some((x, k) => k !== j && x === op.value);
        op.disabled = used; op.textContent = op.value + (used ? "（已選）" : "");
      });
    });
  });
  const ta = $("#ans-text");
  if (ta) ta.oninput = () => { draft.text = ta.value; };
  const sb = $("#btn-submit");
  if (sb) sb.onclick = () => submit(hasOptions, needText);
  const ub = $("#btn-unlock");
  if (ub) ub.onclick = () => { drawUnlocked = true; render(); toast("可以接著畫了，改好再按「更新我的畫」"); };
}

// 猜畫的選項：我這一輪選了哪一個（存在 sessions/{code}/votes/{uid}）
let myVote = null;
async function loadMyVote(poll) {
  if (!poll || (myVote && myVote.poll === poll)) return;
  const d = await getDoc(doc(db, "sessions", code, "votes", user.uid)).catch(() => null);
  if (d && d.exists() && d.data().poll === poll && session?.projection?.poll === poll) { myVote = d.data(); render(); }
}
$("#act-card").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-vote]");
  if (!b || b.disabled) return;
  const p = session?.projection || {};
  if (!p.poll || p.text) return;
  const pick = Number(b.dataset.vote);
  const old = myVote;
  myVote = { uid: user.uid, poll: p.poll, pick, seat: profile.seat };
  render();
  try {
    await setDoc(doc(db, "sessions", code, "votes", user.uid), { ...myVote, at: serverTimestamp() });
  } catch (er) {
    myVote = old; render();
    toast("選擇沒有送出（" + (er.code || er.message) + "）");
  }
});

// 抽籤：記住「這一頁的籤已經翻開了」（重新整理不用再抽一次）
let justOpened = false;
const lotKey = () => `lot_${code}_${session.index}_${user.uid}`;
function lotOpened() { try { return localStorage.getItem(lotKey()) === "1"; } catch (e) { return false; } }
function setLotOpened() { try { localStorage.setItem(lotKey(), "1"); } catch (e) { /* 忽略 */ } }

// 老師投影到大螢幕的想法或統計，學生平板也同步顯示（只能看）
function sharedHtml(s) {
  const p = s.projection || {}, a = s.activity || {};
  if (!["locked", "revealed"].includes(s.state)) return "";
  if (p.mode === "guess" && p.img) {
    // 老師派了選項：在平板上選（公布前都可以改）
    const pick = myVote && myVote.poll === p.poll ? myVote.pick : null;
    const shown = !!p.text && p.answer != null;
    const opts = p.choices ? `<div class="vote-opts">${p.choices.map((c, k) => {
      let cls = pick === k ? "selected" : "";
      if (shown) cls = k === p.answer ? "correct" : pick === k ? "wrong" : "";
      return `<button class="opt ${cls}" data-vote="${k}" ${p.text ? "disabled" : ""}><span class="letter">${LETTERS[k]}</span>${esc(c)}</button>`;
    }).join("")}</div>
      ${shown ? (pick === p.answer ? `<div class="status-bar ok">🎉 猜對了！</div>` : pick == null ? "" : `<div class="status-bar bad">猜錯了，正確是 ${LETTERS[p.answer]}</div>`)
        : pick == null ? `<div class="muted small">選一個你覺得對的句子 👆</div>` : `<div class="status-bar ok">✓ 已選 ${LETTERS[pick]}，老師公布前都可以改</div>`}` : "";
    return `<div class="shared"><div class="shared-head">📺 大螢幕：🤔 作品 ${p.no || ""}，這是哪一句？</div>
      <div class="shared-card">${p.hint && !p.text ? `<div class="guess-hint" style="margin:0 0 8px">💡 提示：${esc(p.hint)}</div>` : ""}<img class="shared-img" data-img="${esc(p.img)}" alt="">
        ${opts}
        ${p.text ? `<div class="guess-ans">📖 ${esc(p.text)}</div>` : p.choices ? "" : `<div class="muted small">想一想，等老師問你 🙋</div>`}
        ${p.who ? `<div class="lbl">畫的人：${esc(p.who)}</div>` : ""}</div></div>`;
  }
  if (p.mode === "answers" && (p.items || []).length) {
    const head = p.kind === "wrong" ? "🎭 有同學這樣想，哪裡誤會了呢？" : "💬 看看大家的想法";
    return `<div class="shared"><div class="shared-head">📺 大螢幕：${head}</div>
      ${p.items.map((it) => `<div class="shared-card">
        <div class="lbl">${it.who ? esc(it.who) : `想法 ${esc(it.label)}`}</div>
        ${it.img ? `<img class="shared-img" data-img="${esc(it.img)}" alt="">` : ""}
        ${it.choice != null && a.options ? `<div><b>${LETTERS[it.choice]}. ${esc(a.options[it.choice])}</b></div>` : ""}
        ${it.multi ? `<div><b>${it.multi.map((k) => `${LETTERS[k]}. ${esc((a.options || [])[k])}`).join("、")}</b></div>` : ""}
        ${it.pairs ? (a.left || []).map((l, k) => `<div>${esc(l)} → <b>${esc(it.pairs[k] || "？")}</b></div>`).join("") : ""}
        ${it.text ? `<div class="txt">${esc(it.text)}</div>` : ""}</div>`).join("")}</div>`;
  }
  if (p.mode === "chart" && (p.counts || []).length) {
    const rows = a.type === "match" ? (a.left || []) : (a.options || []).map((o, i) => `${LETTERS[i]}. ${o}`);
    const max = a.type === "match" ? Math.max(1, p.answered || 0) : Math.max(1, ...p.counts);
    return `<div class="shared"><div class="shared-head">📺 大螢幕：${a.type === "match" ? "每一組答對的人數" : "全班的選擇"}</div>
      ${rows.map((label, i) => `<div class="bar-row" style="grid-template-columns:minmax(4em,auto) 1fr 5em">
        <span>${esc(label)}</span><div><div class="bar" style="width:${(p.counts[i] || 0) / max * 100}%"></div></div><b>${p.counts[i] || 0}${p.answered ? `<small class="pct"> ${Math.round((p.counts[i] || 0) / p.answered * 100)}%</small>` : ""}</b></div>`).join("")}</div>`;
  }
  return "";
}

function loadImages(root) {
  root.querySelectorAll("img[data-img]").forEach((img) => resolveImage(img.dataset.img).then((src) => { img.src = src; }));
}

let confirmArmed = false;
async function submit(hasOptions, needText) {
  const s = session;
  if (hasOptions && draft.choice == null) return toast("請先選一個答案");
  const isMatch = s.activity.type === "match";
  const isMulti = s.activity.type === "multi";
  if (isMulti && !draft.multi.length) return toast("請至少選一個");
  if (isMatch && (s.activity.left || []).some((_, i) => !draft.match[i])) return toast("每一個都要配對喔");
  if (isMatch && matchOneToOne(s.activity) && new Set(draft.match.filter(Boolean)).size < draft.match.filter(Boolean).length) return toast("有答案選了兩次，每個答案只能用一次喔");
  const isDraw = s.activity.type === "draw";
  if (isDraw && (!pad || pad.isEmpty())) return toast("還沒有畫喔");
  if (needText && !draft.text.trim()) return toast(s.activity.type === "text" ? "請寫下你的答案" : isDraw ? "請寫一點提示（例如你畫的是哪個字）" : "請寫下你的判斷理由");
  // 送出後會鎖定：先按一次變成確認，再按一次才真的送出（不用跳出視窗）
  if (s.lock && !isDraw && !confirmArmed) {
    confirmArmed = true;
    const b = $("#btn-submit");
    b.textContent = "確定送出？再按一次（送出後不能改）";
    b.classList.add("ok");
    setTimeout(() => {
      confirmArmed = false;
      if (b.isConnected) { b.textContent = mine ? "更新答案" : "送出"; b.classList.remove("ok"); }
    }, 5000);
    return;
  }
  confirmArmed = false;
  const data = {
    uid: user.uid, index: s.index, seat: profile.seat, name: profile.name,
    choice: hasOptions ? draft.choice : null, text: needText ? draft.text.trim() : "",
    ...(isMatch ? { match: (s.activity.left || []).map((_, i) => draft.match[i] || "") } : {}),
    ...(isMulti ? { multi: [...draft.multi] } : {}),
    ...(isDraw ? (() => {
      const t = drawTaskOf(s.activity, s, user.uid, profile.seat);
      return { drawing: pad.toDataURL(), group: t ? t.k : -1, sentence: t ? t.text : "" };
    })() : {}),
    at: serverTimestamp(),
  };
  const btn = $("#btn-submit"); btn.disabled = true;
  // 網路慢：資料會一直排隊等網路，先告訴學生不要關掉
  const slow = setTimeout(() => toast("網路比較慢，正在送出…請不要關掉這一頁"), 5000);
  try {
    await setDoc(doc(db, "sessions", code, "responses", `${user.uid}_${s.index}`), data);
    clearTimeout(slow);
    mine = data;
    if (isDraw) { drawUnlocked = false; if (pad) pad.changed = false; clearDraft(s.index); }
    toast(isDraw && data.drawing ? "已送出 ✓（老師停止作答前還可以修改）" : "已送出 ✓");
    render();
  } catch (e) {
    clearTimeout(slow);
    btn.disabled = false;
    toast("送出失敗，可能老師已停止作答");
  }
}
