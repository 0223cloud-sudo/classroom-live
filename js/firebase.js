// Firebase 初始化與共用小工具
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signInAnonymously,
  onAuthStateChanged, signOut,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, getDocFromServer, setDoc, updateDoc, deleteDoc, addDoc,
  collection, query, where, getDocs, onSnapshot, serverTimestamp, writeBatch, runTransaction,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, TEACHER_EMAILS } from "./config.js";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export {
  doc, getDoc, getDocFromServer, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where,
  getDocs, onSnapshot, serverTimestamp, writeBatch, runTransaction, onAuthStateChanged, signOut,
};

export function signInGoogle() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return signInWithPopup(auth, provider);
}

export function signInSeat() {
  return signInAnonymously(auth);
}

export function isTeacher(user) {
  return !!user && !!user.email && TEACHER_EMAILS.includes(user.email.toLowerCase());
}

// ---- 圖片：存在 Firestore 的 images 集合（免費方案不用開 Storage）----
const imageCache = new Map();

// 活動裡的圖片欄位可以是網址，或是 "img:文件ID"
// 已經有圖的資料（例如老師手上已有學生的畫）：先放進快取，投影時不用再下載
export function cacheImage(ref, url) {
  if (ref && ref.startsWith("img:") && url) imageCache.set(ref.slice(4), url);
}
export async function resolveImage(ref) {
  if (!ref) return "";
  if (!ref.startsWith("img:")) return ref;
  const id = ref.slice(4);
  if (imageCache.has(id)) return imageCache.get(id);
  const snap = await getDoc(doc(db, "images", id));
  const url = snap.exists() ? snap.data().data : "";
  imageCache.set(id, url);
  return url;
}

// 把上傳的照片縮小成 JPEG，存進 Firestore，回傳 "img:ID"
export async function uploadImage(file) {
  const bitmap = await createImageBitmap(file);
  let maxSide = 1400, quality = 0.82, dataUrl = "";
  for (let i = 0; i < 6; i++) {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    dataUrl = canvas.toDataURL("image/jpeg", quality);
    if (dataUrl.length < 900_000) break; // Firestore 單一文件上限約 1MB
    maxSide *= 0.8; quality -= 0.08;
  }
  const ref = await addDoc(collection(db, "images"), {
    data: dataUrl, name: file.name || "", createdAt: serverTimestamp(),
  });
  imageCache.set(ref.id, dataUrl);
  return "img:" + ref.id;
}

// ---- 小工具 ----
export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function $(sel, root = document) { return root.querySelector(sel); }

export function studentUrl(code) {
  const base = new URL("./", location.href).href;
  return code ? `${base}?s=${code}` : base;
}

export const LETTERS = "ABCDEFGHIJ";

// ---- 分組：座號寫法「1-5」「1,3,5」「1-3,8」都可以 ----
export function parseSeats(str) {
  const out = [];
  for (const part of String(str || "").split(/[,，、\s]+/)) {
    const m = part.match(/^(\d+)\s*[-~～－到]\s*(\d+)$/);
    if (m) { for (let n = Number(m[1]); n <= Number(m[2]); n++) out.push(n); }
    else if (/^\d+$/.test(part)) out.push(Number(part));
  }
  return out;
}
// 這個座號在第幾組（從 0 開始；不在任何一組回傳 -1）
export function groupOfSeat(groups, seat) {
  return (groups || []).findIndex((g) => parseSeats(g.seats).includes(seat));
}

// ---- 畫圖題有兩種派法 ----
// group：依座號分組，每組一句（groups[]）
// random：每人抽籤，隨機派一句（sentences[]；誰拿到哪一句記在 session.deals[頁碼][uid]）
export function isRandomDraw(a) { return !!a && a.type === "draw" && a.deal === "random"; }
// 畫圖題的「每一句」：兩種派法統一成 [{ name, text, seats }]
export function drawGroupsOf(a) {
  if (isRandomDraw(a)) return (a.sentences || []).map((t, k) => ({ name: `第 ${k + 1} 句`, text: t, seats: "" }));
  return (a && a.groups) || [];
}
// 某位學生這一頁要畫哪一句：回傳 { k, name, text }；還沒派到回傳 null
export function drawTaskOf(a, s, uid, seat) {
  if (isRandomDraw(a)) {
    const k = s?.deals?.[s.index]?.[uid];
    return k == null || !(a.sentences || [])[k] ? null : { k, name: `第 ${k + 1} 句`, text: a.sentences[k] };
  }
  const k = groupOfSeat(a.groups, seat);
  return k < 0 ? null : { k, name: a.groups[k].name, text: a.groups[k].text };
}

// ---- 自動更新：開著的頁面每 1 分鐘看一次有沒有新版本 ----
// （以前只在打開頁面時檢查，上課前就開著的平板會一直用舊版）
export function watchVersion(onNew) {
  let told = false;
  const check = async () => {
    try {
      const v = String((await (await fetch("version.json", { cache: "no-store" })).json()).v);
      const cur = localStorage.getItem("appVersion");
      if (cur && v !== cur && !told) { told = !!onNew(v); }
    } catch (e) { /* 離線就下次再看 */ }
  };
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
}

// ---- 倒數計時：頁面上所有 [data-ends] 的元素每半秒更新 ----
export function fmtLeft(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
export function timerHtml(s) {
  const t = s && s.timer;
  if (!t || !t.endsAt || s.state !== "answering") return "";
  return `<span class="countdown" data-ends="${t.endsAt}">⏱ ${fmtLeft(t.endsAt - Date.now())}</span>`;
}
const tickFns = [];
export function onTick(fn) { tickFns.push(fn); }
setInterval(() => {
  document.querySelectorAll("[data-ends]").forEach((el) => {
    const left = Number(el.dataset.ends) - Date.now();
    el.textContent = "⏱ " + (left > 0 ? fmtLeft(left) : "時間到");
    el.classList.toggle("urgent", left <= 10000);
  });
  tickFns.forEach((fn) => { try { fn(); } catch (e) { /* 忽略 */ } });
}, 500);

// ---- 上課中保持螢幕不睡著（平板睡著會斷線、不同步）。支援的瀏覽器才有效（iPad iOS 16.4 以上）----
let wakeLock = null, wantAwake = false;
async function grabWake() {
  if (!wantAwake || wakeLock || document.hidden || !("wakeLock" in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; });
  } catch (e) { /* 不支援或被拒絕就算了 */ }
}
export function keepAwake(on = true) {
  wantAwake = on;
  if (on) grabWake(); else if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}
document.addEventListener("visibilitychange", grabWake);
// iPad 需要使用者碰過畫面才給：第一次點畫面時再要一次
document.addEventListener("pointerdown", grabWake, { passive: true });
