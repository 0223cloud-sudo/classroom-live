# 課堂即時互動系統：給 Claude 的工作說明

這是一位國中老師（教國三，1～3 個班，每班最多 35 人）自己的課堂即時問答系統。老師不是工程師，**一律用繁體中文、白話回答**，少用術語。老師可能在家裡電腦、學校電腦或 Claude Code 網頁版找你，這份文件是共用的記憶。

## 老師的規則（一定要遵守）

1. **老師調過的題目一律不能動。**請你改課程時，只能「新增頁面」或「改老師指名的那一題」。動手前先說清楚會加在第幾頁、改哪裡。
2. **不要任何付費或訂閱。**Firebase 維持免費的 Spark 方案，不升級 Blaze，也不綁信用卡。看到需要付費的選項就跳過，並告訴老師。
3. 先討論、再動手。老師說「還不要做」時，只討論。
4. 改完功能要實際測試，並老實說哪些測過、哪些沒測過。

## 網址

| 用途 | 網址 |
|---|---|
| 老師控制台（老師用 iPad） | https://0223cloud-sudo.github.io/classroom-live/teacher.html |
| 投影畫面（教室電腦） | https://0223cloud-sudo.github.io/classroom-live/screen.html |
| 學生作答（掃 QR Code） | https://0223cloud-sudo.github.io/classroom-live/ |

## 架構

- 純前端：HTML ＋ JavaScript 模組，**沒有建置步驟**，不用 npm。Firebase SDK 從 gstatic CDN 載入（10.12.2）。
- **Firebase**：專案 `cloud-classroom-b46d8`。Google 登入＋匿名登入（「用座號進入」的備用方案），Firestore 位置在 asia-east1。
- **網站**：GitHub Pages，從 `main` 分支的根目錄發布。**推到 main 就會上線**，約 1 分鐘生效。瀏覽器會暫存舊檔最多 10 分鐘，請老師重新整理（電腦按 Ctrl+F5，iPad 把控制台關掉重開）。
- 老師帳號：見 `js/config.js` 的 `TEACHER_EMAILS`，以及 `firestore.rules` 的 `isTeacher()`，兩邊要一致。目前有兩個：個人 Gmail 和學校帳號（2026-12-07 加入；老師同意學校帳號直接寫在公開的程式裡）。兩個帳號權限相同、看到同一份資料。Firebase 主控台只有 Gmail 帳號能進去，瀏覽器同時登入兩個帳號時，主控台網址要用 `/u/1/` 才是 Gmail。

### 檔案

| 檔案 | 內容 |
|---|---|
| `index.html` ＋ `js/student.js` | 學生端：登入、填班級座號姓名、作答 |
| `teacher.html` ＋ `js/teacher.js` | 老師控制台：上課（座位表、投影控制、抽人）、課程編輯器、班級管理、備份 |
| `screen.html` ＋ `js/projection.js` | 投影畫面（老師 iPad 的「切到投影畫面」也用 `projection.js`） |
| `js/firebase.js` | Firebase 初始化、圖片上傳與讀取、共用小工具 |
| `js/textsize.js` | A− / A+ 字體大小，預設依視窗寬度自動放大（用 CSS zoom） |
| `css/style.css` | 全部樣式 |
| `firestore.rules` | 安全規則。**改了之後要請老師（或用老師的瀏覽器）貼到 Firebase 主控台 → Firestore → 規則 → 發布**，推上 GitHub 不會自動生效 |
| `lessons/*.json` ＋ `lessons/index.json` | 「📚 課程庫」：Claude 出的課程放這裡，老師在控制台按一下就能匯入 |

### Firestore 資料

- `classes/{id}`：班級 `{ name }`
- `lessons/{id}`：課程 `{ title, activities[], updatedAt }`，只有老師能讀寫
- `images/{id}`：圖片 `{ data: dataURL }`（免費方案不開 Storage，圖片壓縮後存在這裡）；活動裡的 `image` 欄位寫成 `"img:文件ID"` 或網址
- `drawings/{課堂代碼_頁碼_uid}`：**作品集**，結束課堂時把學生的畫存進來 `{ data, sentence, seat, name, page, session, className, lessonTitle, classDate, savedAt }`。有姓名，規則只讓老師讀寫（2026-12-07 已在 Firebase 發布）。老師在控制台「作品」分頁下載、刪除。
- `profiles/{uid}`：學生 `{ classId, className, seat, name, email }`
  - 老師在「班級」分頁**手動加入**的學生（2026-12-08）：文件 ID 是 `m_班級ID_座號`，多 `manual: true`，沒有 email。用來讓座位表先顯示姓名；同一座號學生自己登記後，座位表以學生登記的為準（`live.roster` 把 manual 排後面）。可一次貼上「座號 姓名」名單。規則加了「老師可以建立／修改 profiles」，**要在 Firebase 主控台發布**才能用。
- `sessions/{4碼代碼}`：一堂課，含目前頁面 `activity`（**拿掉答案的版本**）、`state`（lobby 等待室 → preview 只上大螢幕 → answering → locked → revealed；投影片頁直接 answering）、`reveal`（公布時才寫入答案）、`projection`（大螢幕顯示什麼）
- `sessions/{code}/members/{uid}`、`sessions/{code}/responses/{uid}_{頁碼}`、`sessions/{code}/votes/{uid}`（猜畫選項）：加入的學生與作答。**按「結束課堂」會全部刪除**，作答資料不長期保存。

### 題型（activity.type）

| type | 欄位 | 作答存法 |
|---|---|---|
| `slide` 投影片 | prompt, image | 無 |
| `choice` 選擇題 | options[], answer（位置或 null）, askReason, reasonLabel, explanation | `choice` |
| `multi` 複選題 | options[]（最多 10 個）, answers[], askReason, reasonLabel, explanation | `multi`（位置陣列） |
| `match` 配合題 | left[], right[]（同一行是正確配對，多出來的是干擾項）, askReason, reasonLabel, explanation | `match`（每列選的**文字**；學生看到的右欄會打亂） |
| `text` 簡答題 | prompt, explanation | `text` |
| `draw` 畫圖題 | prompt, `deal`（`"random"`＝每人抽籤；沒有＝依座號分組）, sentences[]（抽籤用）或 groups[{name, seats, text}]（分組用）, askReason, reasonLabel, explanation | `drawing`（JPEG dataURL）＋`group`（第幾句／第幾組）＋`sentence`＋`text` |

### 畫圖題、猜句子、長卷、倒數計時（2026-12 加）

- **畫圖題**：學生依座號（`groupOfSeat`）只看到自己那一組的句子，在 `js/draw.js` 的畫板上畫，送出 JPEG（約幾十 KB，存在 response 的 `drawing`）。大螢幕只顯示組名、不顯示句子。投影學生的畫時只投影圖、不投影「畫的是哪個字」。
- 學生的畫要給大螢幕／其他學生看時，老師端複製一份到 `images`（欄位 `session: 課堂代碼`，對照記在 `session.drawRefs`），**結束課堂時一起刪除**。
- **猜句子**：選擇題加 `drawGroup`（第幾組，從 1 開始），換到這頁時自動把「前面最近的畫圖題」那一組的畫放成題目圖片。每組用哪一張：老師在完整控制台按「⭐ 設為代表」（`session.groupPick`），沒設就用最後交的。編輯器的「產生猜句子題目」會照打亂的順序產生，題目寫「作品 1、2…」，不寫組名（避免照座位順序猜答案）。
- **長卷**：投影片加 `drawScroll: true`（`scrollText` 顯示句子），換頁時排出前面畫圖題每一組的畫；控制台可「⬇ 下載長卷圖片」。
- **倒數計時**：`session.timer = { endsAt, secs }`，作答中才有按鈕（1／3／5／10 分）。時間到由老師的裝置自動「停止作答」，所以老師控制台要開著。換頁、改狀態都會清掉計時。
- 範例課程：`lessons/yu-song-yuansi.json`（〈與宋元思書：抽籤畫句子・猜句子〉，8 頁）。

### 抽籤畫句子・口頭猜（2026-12-07 老師決定的做法）

- 老師的決定：**每個人都畫**（不是每排一張）；句子**抽籤、隨機派**；猜的時候**老師口頭問**，不用平板選項；倒數計時**老師按了才開始**；畫要**保存**，並且可以刪除。〈與宋元思書〉用 11 句：「負勢競上……千百成峰」合成一句、「橫柯上蔽……有時見日」合成一句，「鳶飛戾天者」「經綸世務者」兩句分開。
- **派籤**（`ensureDeals`）：老師的控制台用 Firestore 交易，把句子派給每位加入的學生，記在 `session.deals[頁碼][uid] = 第幾句`；每句人數盡量平均，晚到的補派到人數最少的句子。手機和 iPad 同時開也不會重複派。共同工具在 `firebase.js`：`isRandomDraw`、`drawGroupsOf`、`drawTaskOf`。
- **學生端**：開放作答後先看到一張籤，按「點我抽籤」才翻開（翻開過記在 localStorage，重新整理不用再抽）。大螢幕不顯示句子。
- **口頭猜**（停止作答後，畫圖題的控制按鈕）：「🎲 抽一張畫來猜」→ `projection = { mode: "guess", img, no, uid, text: "", who: "" }`，大螢幕和學生平板只顯示畫；「📖 公布句子」才寫入 `text`；「👤 顯示作者」寫入 `who`（預設不顯示）。抽過的記在 `session.guessed[頁碼]`，不重複。完整控制台每張畫有「📺 投影這張來猜」，並顯示大螢幕上那張是誰畫的、哪一句。
- **點座號投影**（2026-12-08）：畫圖題停止作答後，在**完整控制台**點已交畫的座號＝`guessShow(uid)` 投影那張畫（上課畫面的座號不能點，老師選的，避免鏡像時洩漏作者）。
- **📝 派選項給大家選**（2026-12-08，老師自己決定要不要派，不派就口頭問）：`guessPoll()` 在 `projection` 加 `choices`（正確句＋其他句隨機 5 句，共 6 個、打亂）和 `poll`（每輪新的 ID）。學生在平板選，存 `sessions/{code}/votes/{uid}` `{ uid, poll, pick, seat }`，公布前都能改（規則擋：要 guess 模式、poll 相同、`projection.text` 還是空的）。大螢幕同時顯示 6 個選項；按「📖 公布句子」時寫入 `projection.answer`、`projection.counts`，大螢幕標出正解和每個選項幾人。畫的人自己也跟大家一樣選（老師沒指定，為了不洩漏作者）。完整控制台顯示每個選項誰選了。`votes` 結束課堂時一起刪除；規則已在 Firebase 發布（2026-12-08）。
- **🖥 這台當投影畫面**：上課畫面和完整控制台都有這顆按鈕，按了只剩大螢幕畫面（右下角淡淡的「回控制台」可以回來）。iPad 接 HDMI 時用，另外用手機操作。
- **結束課堂**：先把所有畫存進 `drawings`，**存不進去就不結束**（跳出說明），免得畫被刪掉。
- Browser pane 測試時，`confirm()` 會自動回答「取消」；測試結束課堂、刪除時，要先在頁面把 `window.confirm` 改成回傳 true。

新增題型時，要一起改：編輯器（`TYPE_NAMES`、`actEditor`、`saveLesson`、新增按鈕）、`stripActivity`（不能把答案給學生）、學生端 `render`/`submit`、老師端（`isCorrect`、座位表顏色、答案列表、長條圖、公布答案）、`projection.js`（題目、統計圖、並排答案）。

## 上課時的畫面（2026-10-21 起）

老師的 iPad 常常是鏡像或 HDMI 投影到大螢幕，所以 **iPad 畫面＝全班看到的畫面**。
- **上課畫面**（`liveView = "class"`，寬螢幕預設）：題目＋已交人數＋只有座號的亮燈＋操作按鈕，**沒有姓名和對錯**，投影出去也安全。
- **完整控制台**（`liveView = "private"`，手機預設）：姓名、對錯、挑答案、抽人。老師常用手機開這個，手機和 iPad 可以同時操作，透過 Firestore 自動同步。
- 從上課畫面切到完整控制台會先跳警告。鏡像投影時沒有辦法在 iPad 上「私下」看，只能用手機或投影機的「凍結」。
- 大螢幕自動切換：換頁、開放作答、公布答案都會自動切回「題目」；**作答中不能投影統計或並排答案**（`setProjection` 會擋）。
- 討論（停止作答後）：「💬 看看大家的想法」挑答案不同的 2～4 份（預設匿名，可切換顯示姓名）；「🎭 看看答錯的原因」只抽答錯的、每種錯法一份、一律匿名（需要有標準答案）；完整控制台還能點選後「📌 投影選取的想法」。投影的想法存 `projection.items[].uid`（學生查不到是誰）、具名時才有 `who`；`session.shown` 是本堂投影紀錄，老師控制台用 uid 對回姓名。
- 學生平板在停止作答後，會同步顯示大螢幕上的想法或統計（`sharedHtml`）。
- 投影畫面 `screen.html`（短網址 `/tv`）**不用登入**，自動匿名連線並跟著最新開始的課堂，因為學校電腦重開機會清空。
- 「🔒 送出後鎖定」（`session.lock`，預設開）：學生送出要按兩次確認，送出後不能改。目前只在前端擋，Firestore 規則還沒加上這條。

## 教學設計（不要改掉這個核心）

全班先各自作答 → 老師看座位表掌握誰交了、誰會 → 挑幾份答案**匿名**並排投影 → 討論不同想法 → 老師統一公布答案。
老師的 iPad 有時會**鏡像投影**，所以「🛡 鏡像安全模式」打開時，座位表不能顯示姓名和對錯。

## 已有的保護

- 打開編輯、複製、下載備份、開始上課，都會先讀資料庫的**最新版本**。
- 編輯時如果課程被別處改了，畫面會提醒；儲存時會讓老師選「載入最新版／仍然儲存／取消」。
- 如果你要用程式直接寫入老師的課程，一定先讀最新版，只插入新頁，絕不覆蓋老師的修改。

## 發布流程

- **每次發布都要更新 `version.json` 的版本號**（例如 `2026-10-19.3`）。三個頁面打開時會檢查這個檔案，版本變了就強制下載最新檔案並重新整理一次；不改版本號，老師的 iPad 可能要等 10 分鐘以上才看到新功能。老師控制台右上角會顯示目前版本，可以請老師念給你聽來確認。
- 新增 JS 或 CSS 檔案時，要把它加進三個 HTML 裡「自動更新」那段的 `files` 清單。
- 在家裡電腦：直接 commit 到 `main` 並 push，就會上線。
- 在 Claude Code 網頁版：改在分支上，**跟老師確認後合併到 `main`**，網站才會更新。合併後告訴老師大約 1 分鐘後重新整理。
- commit 訊息用英文，結尾加：`Co-Authored-By: Claude <noreply@anthropic.com>`

## 測試方式

- 本機：`python -m http.server 5173`，打開 http://localhost:5173/ （localhost 已在 Firebase 授權網域內）。
- 完整流程測試可以用「用座號進入」當測試學生（座號 35、姓名「測試學生」），測完要**刪掉測試課堂和測試學生資料**。
- 不要在老師的真實課程上做測試；需要時建一份「ZZ測試課程（可刪）」，測完刪除。

## 課程備份

老師的雲端硬碟：🏫勝利國中 › 系統課程，**每份課程一個資料夾**，裡面放「課程名｜系統備份.json」（含照片，可用控制台「匯入／還原」還原）、「課程名｜題目一覽」（Google 文件）、照片檔。

## 之後可能做的功能（老師提過或討論過）

討論後再答一次、在圖片上點出線索、隨機派題卡找組員（`feature/random-deal` 分支，2026-11-24，還沒合併）、課堂遊戲（分組競賽、RPG 闖關）、AI 出題。學生頁的大圖在 Chromebook 上可能要往下捲才看得到選項，老師會看過學生畫面後再決定要不要調整。

## 2026-12-08 修：不同步、速度慢、畫筆不順

- **不同步**：老師手機按成「開始上課」開出第二堂課（大螢幕跟著最新那堂）。現在「上課」首頁的進行中課堂用 `onSnapshot` 自動更新（`renderLive`、`stopLiveList`），有課在上時最上面出現「▶ 加入這堂課（手機當遙控器）」；已經有課時按「開始上課」會先 `confirm` 警告。`updateDoc` 在 teacher.js 包了一層：失敗或 6 秒沒送到就 toast 提醒；網路斷線／恢復也會提醒。
- **速度**：`renderLiveBody` 最多每 0.25 秒重畫一次；完整控制台的學生畫用 `data-dkey` 佔位、`reuseDrawings` 重用同一個 `<img>`。「已加入人數」寫入改成 1.5～2.5 秒一次（`scheduleProjectionStats`，亂數錯開手機和 iPad），派籤等 1～1.5 秒一起派。`renderScreen` 內容沒變不重畫、QR Code 快取；學生端「已加入人數」變了不重畫。
- **畫筆**：`draw.js` 畫的時候只接畫新的一小段（`extend`/`finish`），不再每動一下整張重畫（測試：150 筆塗色，舊版 27 秒、新版 0.05 秒）。防手掌改成「筆按著或剛離開 0.8 秒內」才不理手指，筆放下後手指可以畫；手掌先碰到、筆再下去時，手掌那筆會刪掉。
- 手機開「上課畫面」時 QR Code 太大超出螢幕：`style.css` 最後的 `@media (max-width: 700px)` 改成上下排。
- 測試方法：把 `js/firebase.js` 換成假的資料庫（記憶體）用 Playwright 開，手機尺寸用 iPhone 13。

### 2026-12-08 第二輪（版本 2026-12-08.5）

- **開著的頁面自動更新**：`firebase.js` 的 `watchVersion` 每 1 分鐘（和回到畫面時）檢查 `version.json`。投影畫面直接重新整理；學生端等「不在作答中，或已送出且沒有再改」才重新整理（`safeToReload`）；老師控制台只跳出「🆕 有新版本」按鈕（老師可能在編輯課程）。以前上課前就開著的平板會一直用舊版，修好的東西沒生效。
- **平板／電腦睡醒**：學生端和投影畫面回到畫面時馬上 `getDoc` 重讀課堂。投影畫面改成先用查詢找課堂，再直接盯那一堂的文件（`follow`）。
- **手機點座號看畫**：畫圖題作答中點座號＝在手機上看那張畫（`detail`）；停止作答後點座號＝投影來猜（不變）。原本點了沒反應的原因：手機點一下打開視窗時，同一下點擊落在視窗背景上把它關掉 → `modal()` 剛打開 0.5 秒內不理背景點擊。手指按著時也暫停控制台重畫（`pressing`）。`.seat` 加了不能選字、不跳長按選單。
- **畫筆**：上一筆漏掉「放開」時不再卡住（新的一筆直接開始）；`lostpointercapture` 也算放開；防手掌只在筆按著或剛離開 0.5 秒內，筆 3 秒沒動就當作放開。

### 2026-12-08 第三輪（版本 2026-12-08.6）

- 老師的大螢幕是 **iPad 鏡像**，老師用手機當遙控器。iPad 放著沒人碰時，即時連線可能變慢或斷掉 → 公布答案後學生都看到了，iPad（大螢幕）還沒出現。現在老師控制台和 `screen.html` 每 4 秒用 `getDocFromServer` 主動讀一次課堂（`applySession`、`poll`），一樣的內容不重畫。模擬「即時連線斷掉」時，答案約 2～4 秒內出現。
- `applySession` 跳過相同內容時，要先確認 `respIndex` 已經對上，不然剛進課堂時不會訂閱學生作答（第一次寫錯過，測試抓到）。
