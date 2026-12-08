// 畫圖板：學生在平板上用手指或觸控筆畫圖（畫圖題用）
// 筆畫記在記憶體裡，畫面重畫時把同一塊畫布接回去，畫到一半不會不見。

export const PAD_W = 1000, PAD_H = 700;
const COLORS = ["#23262b", "#7a7f87", "#8a5a2b", "#2e8b57", "#9ccc65", "#2f6fdb", "#7fd3f7", "#d64545", "#f2a33a", "#f4d03f"];
const SIZES = [{ n: "細", w: 4 }, { n: "中", w: 10 }, { n: "粗", w: 24 }, { n: "塗色", w: 56 }];

export function createPad() {
  const el = document.createElement("div");
  el.className = "pad";
  el.innerHTML = `
    <div class="pad-tools">
      <div class="pad-colors">${COLORS.map((c, i) => `<button type="button" class="pad-color ${i === 0 ? "on" : ""}" data-color="${c}" style="background:${c}" aria-label="顏色"></button>`).join("")}</div>
      <div class="pad-row">
        ${SIZES.map((s, i) => `<button type="button" class="btn ghost sm pad-size ${i === 1 ? "on" : ""}" data-size="${s.w}">${s.n}</button>`).join("")}
        <button type="button" class="btn ghost sm" data-tool="eraser">🧽 橡皮擦</button>
        <span class="grow"></span>
        <button type="button" class="btn ghost sm" data-tool="undo">↩ 復原</button>
        <button type="button" class="btn ghost sm" data-tool="clear">🗑 全部清除</button>
      </div>
    </div>
    <canvas width="${PAD_W}" height="${PAD_H}"></canvas>`;
  const canvas = el.querySelector("canvas");
  // desynchronized：支援的瀏覽器（Chrome、Android）筆跡延遲更低；iPad 不支援會自動忽略
  const ctx = canvas.getContext("2d", { desynchronized: true }) || canvas.getContext("2d");
  const pad = {
    el, strokes: [], bg: null, enabled: true, changed: false,
    color: COLORS[0], size: SIZES[1].w, eraser: false,
    onChange: null, // 每畫完一筆／復原／清除後呼叫（學生端用來自動暫存）
  };
  const changed = () => { pad.changed = true; if (pad.onChange) pad.onChange(); };
  let cur = null, clearArmed = false, penDown = false, lastPen = 0;

  function style(s) {
    ctx.strokeStyle = s.erase ? "#ffffff" : s.color;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = s.size; ctx.lineCap = "round"; ctx.lineJoin = "round";
  }
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  // 整筆重畫（復原、清除、重新整理時才用）
  function line(s) {
    style(s);
    const p = s.pts;
    if (p.length === 1) { ctx.beginPath(); ctx.arc(p[0][0], p[0][1], s.size / 2, 0, Math.PI * 2); ctx.fill(); return; }
    ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
    let m = p[0];
    for (let i = 1; i < p.length - 1; i++) {
      m = mid(p[i], p[i + 1]);
      ctx.quadraticCurveTo(p[i][0], p[i][1], m[0], m[1]);
    }
    ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
    ctx.stroke();
  }
  // 畫的時候只接著畫新的那一小段（以前每動一下就整張重畫，畫越多越鈍）
  function extend(s, from) {
    const p = s.pts;
    style(s);
    ctx.beginPath();
    for (let i = Math.max(1, from); i < p.length - 1; i++) {
      const a = i === 1 ? p[0] : mid(p[i - 1], p[i]);
      const b = mid(p[i], p[i + 1]);
      ctx.moveTo(a[0], a[1]);
      ctx.quadraticCurveTo(p[i][0], p[i][1], b[0], b[1]);
    }
    ctx.stroke();
  }
  function finish(s) {
    const p = s.pts;
    if (p.length < 2) return;
    const a = p.length === 2 ? p[0] : mid(p[p.length - 2], p[p.length - 1]);
    style(s);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]); ctx.stroke();
  }
  function redraw() {
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, PAD_W, PAD_H);
    if (pad.bg) ctx.drawImage(pad.bg, 0, 0, PAD_W, PAD_H);
    pad.strokes.forEach(line);
  }
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * PAD_W, (e.clientY - r.top) / r.height * PAD_H];
  };
  // 防手掌：只有「筆正在畫」或「筆剛離開 0.5 秒內」才不理手指；筆放下以後手指照常可以畫
  // （筆 3 秒沒動就當作已經放開，免得漏掉「放開」時手指一直不能畫）
  const palm = () => (penDown && Date.now() - lastPen < 3000) || Date.now() - lastPen < 500;

  canvas.addEventListener("pointerdown", (e) => {
    if (!pad.enabled) return;
    // 滑鼠／觸控板（Chromebook）：只有左鍵能畫；右鍵、兩指點按不畫
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    if (e.pointerType === "pen") {
      penDown = true; lastPen = Date.now();
      // 手掌先碰到、正在「畫」的那一筆不算
      if (cur && cur.touch) { pad.strokes.splice(pad.strokes.indexOf(cur), 1); cur = null; redraw(); }
    } else if (e.pointerType === "touch" && palm()) return;
    // 上一筆沒有收到「放開」（平板偶爾會漏掉）：直接結束它，不要讓畫板卡住
    if (cur) { if (cur.pen && e.pointerType !== "pen" && Date.now() - lastPen < 3000) return; finish(cur); delete cur.id; delete cur.touch; delete cur.pen; cur = null; }
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
    cur = { color: pad.color, size: pad.size, erase: pad.eraser, pts: [pos(e)], id: e.pointerId, touch: e.pointerType === "touch", pen: e.pointerType === "pen" };
    pad.strokes.push(cur);
    pad.changed = true;
    line(cur);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!cur || e.pointerId !== cur.id) return;
    e.preventDefault();
    if (e.pointerType === "pen") lastPen = Date.now();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const from = cur.pts.length - 1;
    for (const ev of evs.length ? evs : [e]) cur.pts.push(pos(ev));
    extend(cur, from);
  });
  const end = (e) => {
    if (e.pointerType === "pen") { penDown = false; lastPen = Date.now(); }
    if (cur && e.pointerId === cur.id) { finish(cur); delete cur.id; delete cur.touch; delete cur.pen; cur = null; changed(); }
  };
  canvas.addEventListener("lostpointercapture", end);
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  // 右鍵選單不要跳出來（Chromebook 觸控板兩指點按）
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  // iPad：避免畫圖時整頁跟著捲動或放大
  canvas.addEventListener("touchstart", (e) => { if (pad.enabled) e.preventDefault(); }, { passive: false });

  el.querySelectorAll("[data-color]").forEach((b) => b.onclick = () => {
    pad.color = b.dataset.color; pad.eraser = false;
    el.querySelectorAll("[data-color]").forEach((x) => x.classList.toggle("on", x === b));
    el.querySelector("[data-tool=eraser]").classList.remove("on");
  });
  el.querySelectorAll("[data-size]").forEach((b) => b.onclick = () => {
    pad.size = Number(b.dataset.size);
    el.querySelectorAll("[data-size]").forEach((x) => x.classList.toggle("on", x === b));
  });
  el.querySelector("[data-tool=eraser]").onclick = (e) => {
    pad.eraser = !pad.eraser;
    e.currentTarget.classList.toggle("on", pad.eraser);
  };
  el.querySelector("[data-tool=undo]").onclick = () => {
    if (!pad.enabled) return;
    pad.strokes.pop(); redraw(); changed();
  };
  el.querySelector("[data-tool=clear]").onclick = (e) => {
    if (!pad.enabled) return;
    const b = e.currentTarget;
    // 按兩次才清除，避免不小心按到
    if (!clearArmed) {
      clearArmed = true; b.textContent = "再按一次清除";
      setTimeout(() => { clearArmed = false; b.textContent = "🗑 全部清除"; }, 3000);
      return;
    }
    clearArmed = false; b.textContent = "🗑 全部清除";
    pad.strokes = []; pad.bg = null; redraw(); changed();
  };

  pad.isEmpty = () => !pad.bg && !pad.strokes.some((s) => !s.erase);
  pad.setEnabled = (on) => { pad.enabled = on; el.classList.toggle("locked", !on); };
  // 已經送出過的圖（重新整理後）當作底圖，可以接著畫
  pad.setBackground = (dataUrl) => new Promise((resolve) => {
    if (!dataUrl) return resolve();
    const img = new Image();
    img.onload = () => { pad.bg = img; redraw(); resolve(); };
    img.onerror = () => resolve();
    img.src = dataUrl;
  });
  // 存成 JPEG（Firestore 一份資料上限約 1MB，畫圖通常只有幾十 KB）
  pad.toDataURL = () => {
    redraw();
    let q = 0.8, url = canvas.toDataURL("image/jpeg", q);
    while (url.length > 700_000 && q > 0.3) { q -= 0.15; url = canvas.toDataURL("image/jpeg", q); }
    return url;
  };
  // 自動暫存用：直接拿目前畫布（不重畫，避免畫到一半閃一下）
  pad.snapshot = () => canvas.toDataURL("image/jpeg", 0.6);
  redraw();
  return pad;
}
