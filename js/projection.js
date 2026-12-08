// 投影畫面：screen.html 與老師控制台的「切到投影畫面」共用
import { esc, resolveImage, studentUrl, LETTERS, timerHtml, isRandomDraw } from "./firebase.js";

const qrCache = new Map();
export function qrSvg(text) {
  // 同一個網址只產生一次（以前每有一個學生加入就重新產生）
  if (qrCache.has(text)) return qrCache.get(text);
  const svg = makeQr(text);
  qrCache.set(text, svg);
  return svg;
}
function makeQr(text) {
  // qrcode-generator（由 <script> 載入成全域變數 qrcode）
  const qr = window.qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
}

export async function renderScreen(root, s) {
  // 內容沒變就不重畫（課堂資料常常只是別人的派籤改了）
  const key = JSON.stringify(s ? { ...s, deals: null, guessed: null, drawRefs: null, shown: null } : null);
  if (root._screenKey === key && root.firstChild) return;
  root._screenKey = key;
  if (!s) {
    root.innerHTML = `<div class="screen-body s-blank"><div class="big">等待老師開始上課…</div></div>`;
    return;
  }
  const p = s.projection || { mode: "question" };
  const a = s.activity || {};
  const top = `<div class="screen-top"><span>${esc(s.className)}・${esc(s.lessonTitle)}</span>
    ${timerHtml(s)}
    <span>課堂代碼 <b>${esc(s.code)}</b>・${s.state === "lobby" ? "等待開始" : `第 ${s.index + 1} / ${s.total} 頁`}</span></div>`;
  let body = "";

  if (p.mode === "join") {
    const url = studentUrl(s.code);
    body = `<div class="s-join">
      <div class="qr">${qrSvg(url)}</div>
      <div>
        <div style="font-size:1.2em;font-weight:700">掃描 QR Code 加入</div>
        <div class="muted" style="font-size:.7em;margin:.4em 0 1em;word-break:break-all">${esc(url)}</div>
        <div class="muted" style="font-size:.8em">或輸入課堂代碼</div>
        <div class="s-code">${esc(s.code)}</div>
        <div style="margin-top:.6em">已加入 <b>${p.joined ?? 0}</b> 人</div>
      </div></div>`;
  } else if (p.mode === "guess") {
    // 猜句子：老師抽一張畫，匿名放大；按「公布句子」才出現答案
    body = `<div class="s-guess">
      <div class="s-guess-head">🤔 作品 ${esc(p.no || "")}：這是哪一句？</div>
      <div class="s-guess-img ${p.choices ? "with-opts" : ""}">${p.img ? `<img data-img="${esc(p.img)}" alt="">` : ""}</div>
      ${p.choices ? `<div class="s-guess-opts">${p.choices.map((c, k) => {
        const shown = p.text && p.answer != null;
        const cls = shown ? (k === p.answer ? "right" : "dim") : "";
        return `<div class="s-guess-opt ${cls}"><b>${LETTERS[k]}</b><span>${esc(c)}</span>${shown ? `<em>${(p.counts || [])[k] || 0} 人</em>` : ""}</div>`;
      }).join("")}</div>` : ""}
      ${p.hint && !p.text ? `<div class="s-guess-hint">💡 提示：${esc(p.hint)}</div>` : ""}
      ${p.text ? `<div class="s-guess-ans">📖 ${esc(p.text)}</div>` : ""}
      ${p.who ? `<div class="muted" style="font-size:.7em;text-align:center">畫的人：${esc(p.who)}</div>` : ""}
    </div>`;
  } else if (p.mode === "blank") {
    body = `<div class="s-blank"><div class="big">${esc(s.lessonTitle)}</div><div>請看老師 👀</div></div>`;
  } else if (p.mode === "chart" && a.type === "match") {
    const counts = p.counts || [];
    const n = Math.max(1, p.answered || 0);
    body = `<div class="s-prompt">${esc(a.prompt)}</div>
      <div class="muted" style="font-size:.7em;margin-bottom:.4em">每一組答對的人數</div>
      <div class="s-bars">${(a.left || []).map((l, i) => `
        <div class="s-bar-row"><b>${esc(l)}</b>
          <div><div class="s-bar ok" style="width:${(counts[i] || 0) / n * 100}%"></div></div>
          <b>${counts[i] || 0}<small class="pct">${pct(counts[i], p.answered)}</small></b></div>`).join("")}
      </div>
      <div class="muted" style="margin-top:.6em;font-size:.75em">已作答 ${p.answered ?? 0} 人</div>`;
  } else if (p.mode === "chart") {
    const counts = p.counts || [];
    const max = Math.max(1, ...counts);
    const ans = s.state === "revealed" ? s.reveal?.answer : null;
    const ansSet = s.state === "revealed" ? s.reveal?.answers || [] : [];
    body = `<div class="s-prompt">${esc(a.prompt)}</div>
      ${a.type === "multi" ? `<div class="muted" style="font-size:.7em;margin-bottom:.4em">每個選項被選的人數（複選）</div>` : ""}
      <div class="s-bars">${(a.options || []).map((o, i) => `
        <div class="s-bar-row"><b>${LETTERS[i]}. ${esc(o)}</b>
          <div><div class="s-bar ${ans === i || ansSet.includes(i) ? "ok" : ""}" style="width:${(counts[i] || 0) / max * 100}%"></div></div>
          <b>${counts[i] || 0}<small class="pct">${pct(counts[i], p.answered)}</small></b></div>`).join("")}
      </div>
      <div class="muted" style="margin-top:.6em;font-size:.75em">已作答 ${p.answered ?? 0} 人</div>`;
  } else if (p.mode === "answers") {
    const items = p.items || [];
    const head = p.kind === "wrong" ? "🎭 有同學這樣想，哪裡誤會了呢？" : a.type === "draw" ? "🖌 看看大家的畫" : items.length > 1 ? "💬 看看大家的想法" : "💬 看看這個想法";
    body = `<div class="s-prompt" style="font-size:1.1em">${esc(a.prompt)}</div>
      <div class="muted" style="font-size:.75em;margin-bottom:.4em">${head}</div>
      ${items.length ? `<div class="s-cards">${items.map((it) => `
        <div class="s-card ${it.img ? "has-img" : ""}"><div class="lbl">${it.who ? `🎲 ${esc(it.who)}` : `💭 ${a.type === "draw" ? "作品" : "想法"} ${esc(it.label)}`}</div>
          ${it.img ? `<img class="s-drawing" data-img="${esc(it.img)}" alt="">` : ""}
          ${it.choice != null && a.options ? `<div class="ch">${LETTERS[it.choice]}. ${esc(a.options[it.choice])}</div>` : ""}
          ${it.multi ? `<div class="ch">${it.multi.map((k) => `${LETTERS[k]}. ${esc((a.options || [])[k])}`).join("、") || "（沒有選）"}</div>` : ""}
          ${it.pairs ? (a.left || []).map((l, k) => `<div class="pair">${esc(l)} → <b>${esc(it.pairs[k] || "？")}</b></div>`).join("") : ""}
          ${it.text ? `<div class="txt">${esc(it.text)}</div>` : ""}
        </div>`).join("")}</div>` : `<div class="muted">（老師還沒有挑選答案）</div>`}`;
  } else if (a.type === "slide" && a.scroll) {
    // 長卷：把各組的畫依課文順序排在一起
    body = `${a.prompt ? `<div class="s-prompt" style="font-size:1.1em">${esc(a.prompt)}</div>` : ""}
      <div class="s-scroll">${a.scroll.map((it, i) => `<div class="s-scroll-item">
        <div class="s-scroll-img">${it.img ? `<img data-img="${esc(it.img)}" alt="">` : `<span class="muted">（沒有交圖）</span>`}</div>
        <div class="s-scroll-cap"><b>${i + 1}</b> ${it.text ? esc(it.text) : esc(it.name)}</div></div>`).join("")}</div>`;
  } else if (isRandomDraw(a)) {
    // 抽籤畫圖：大螢幕不顯示句子，只說明怎麼玩
    const stateTag = s.state === "preview" || s.state === "lobby" ? `<span class="tag wait">等一下開始抽籤</span>` :
      s.state === "answering" ? `<span class="tag">🎴 抽籤・畫圖中</span>` : `<span class="tag wait">停筆</span>`;
    body = `<div class="s-prompt">${esc(a.prompt)}</div><div style="font-size:.6em;margin-bottom:.6em">${stateTag}</div>
      <div class="s-lot-rule">
        <div>🎴 每個人在平板上抽一支籤，抽到課文裡的一句</div>
        <div>🖌 照著那一句畫出來，<b>圖上不能寫課文的字</b></div>
        <div>🤫 不要讓別人看到你的句子</div>
        <div>🤔 等一下老師會抽幾張畫，大家來猜是哪一句！</div>
      </div>
      <div class="muted" style="font-size:.7em;margin-top:.8em">籤筒裡共有 ${(a.sentences || []).length} 句</div>`;
  } else if (a.type === "draw") {
    // 畫圖題：大螢幕只顯示有哪幾組，不顯示句子（避免別組先看到答案）
    const stateTag = s.state === "preview" || s.state === "lobby" ? `<span class="tag wait">等一下開始畫</span>` :
      s.state === "answering" ? `<span class="tag">🖌 各組畫圖中</span>` : `<span class="tag wait">停筆</span>`;
    body = `<div class="s-prompt">${esc(a.prompt)}</div><div style="font-size:.6em;margin-bottom:.6em">${stateTag}</div>
      <div class="s-groups">${(a.groups || []).map((g) => `<span>${esc(g.name)}</span>`).join("")}</div>
      <div class="muted" style="font-size:.7em;margin-top:.8em">每一排的句子只會出現在自己的平板上，不要給別排看到喔 🤫</div>`;
  } else {
    // question
    const revealed = s.state === "revealed";
    const ans = revealed ? s.reveal?.answer : null;
    const ansSet = revealed ? s.reveal?.answers || [] : [];
    const opts = (a.options || []).length
      ? `${a.type === "multi" ? `<div class="muted" style="font-size:.65em">（可以選很多個）</div>` : ""}<div class="s-opts">${a.options.map((o, i) => `
          <div class="s-opt ${ans === i || ansSet.includes(i) ? "correct" : ""}"><span class="letter">${LETTERS[i]}</span>${esc(o)}</div>`).join("")}</div>`
      : "";
    let match = "";
    if (a.type === "match") {
      const pairs = revealed ? s.reveal?.pairs || [] : [];
      match = `<div class="s-match">${(a.left || []).map((l, i) => `
          <div class="s-match-row ${pairs[i] ? "ok" : ""}"><b>${esc(l)}</b><span>→</span><b>${pairs[i] ? esc(pairs[i]) : "？"}</b></div>`).join("")}</div>
        ${revealed ? "" : `<div class="s-pool">${(a.choices || []).map((c) => `<span>${esc(c)}</span>`).join("")}</div>`}`;
    }
    const explain = revealed && s.reveal?.explanation
      ? `<div class="s-explain">${esc(s.reveal.explanation)}</div>` : "";
    const stateTag = a.type === "slide" ? "" :
      s.state === "preview" || s.state === "lobby" ? `<span class="tag wait">先看題目，等一下開放作答</span>` :
      s.state === "answering" ? `<span class="tag">作答中</span>` :
      s.state === "locked" ? `<span class="tag wait">已停止作答</span>` : `<span class="tag ok">公布答案</span>`;
    // 選項或配對很多時字小一點，投影幕才放得下
    const many = (a.options || []).length > 5 || (a.left || []).length > 5;
    const side = `<div class="s-prompt">${esc(a.prompt)}</div><div style="font-size:.6em">${stateTag}</div>${opts}${match}${explain}`;
    body = a.image
      ? `<div class="s-split"><div class="s-side ${many ? "many" : ""}">${side}</div><div class="s-img"><img data-img="${esc(a.image)}" alt=""></div></div>`
      : `<div class="${many ? "many" : ""}">${side}</div>`;
  }

  root.innerHTML = `${top}<div class="screen-body">${body}</div>`;
  for (const img of root.querySelectorAll("img[data-img]")) {
    resolveImage(img.dataset.img).then((src) => { img.src = src; });
  }
}

// 人數 → 百分比（已作答人數為分母）
function pct(n, total) {
  return total ? ` ${Math.round((n || 0) / total * 100)}%` : "";
}
