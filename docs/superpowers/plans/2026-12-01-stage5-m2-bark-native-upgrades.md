# 双城约会纪念册 · M5.2（Bark 原生能力拉满）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 Bark V2 iOS 原生能力全面产品化——为双城信号台新增三档打扰分级（含 23:30–07:30 深夜护睡默认轻悄悄与紧急呼叫 5 分钟防轰炸冷却）、锁屏随手拍与手绘涂鸦看图（自建版 Locket）、专属小狗/小猪通知头像与实时双城心情副标题、按类通知分组、防社死「隐私盲盒」刮刮遮罩、快捷复制识别，以及消息撤回同步清除对方手机通知栏推送。

**Architecture:** 坚持零构建原生 ESM + 零停机向后兼容迁移原则：前端在 `js/utils/stage5-signal-logic.js` 扩充 M5.2 纯逻辑（深夜护睡判定、打扰级别到 Bark 参数映射、快捷复制码提取、隐私盲盒本地揭晓集合、M5.2 字段归一化），在 `js/utils/image-compressor.js` 支持按场景指定 `image/jpeg`（保障 iOS `UNNotificationAttachment` 100% 兼容锁屏大图），并拆出独立涂鸦组件 `js/modules/doodle.js` 防止 `signals.js` 臃肿。后端在 `supabase/functions/two-city-api/bark.ts` 实现完整 Bark V2 JSON 载荷与 `delete: "1"` 撤回指令，在 `signals.ts` & `index.ts` 新增 `POST /signals/upload-url`、`POST /signals/recall`、24 小时 Bark 附图签名 URL、实时心情 `subtitle` 拼装与 `42703` 未迁移列自动降级兜底，确保代码先推上线也不会在执行 SQL 前报错。

**Tech Stack:** Native ES Modules, HTML5 Canvas (Pointer Events), Tailwind CSS CDN + CSS Custom Properties, Supabase Edge Functions (Deno/TypeScript), Supabase Postgres (RLS + Partial Index), Supabase Storage (`couple-photos` Private Bucket), Bark APNs V2 API, Node.js v24 `node:test`.

---

## 文件清单与职责边界

- **Create**: `assets/icons/avatar-dog.png`、`assets/icons/avatar-pig.png` — 由现有双人头像裁切生成的 192×192 PNG，专供 iOS Bark `icon` 稳定展示。
- **Modify**: `supabase/schema.sql` — 为 `public.love_signals` 追加 `urgency`、`image_path`、`is_spoiler`、`deleted_at` 列及 `idx_love_signals_active_created_at` 部分索引。
- **Modify**: `js/utils/stage5-signal-logic.js` — 新增常量与纯函数：`SIGNAL_URGENCIES`、`URGENT_COOLDOWN_MS`、`isBeijingQuietHours`、`resolveDefaultUrgency`、`extractCopyableSnippet`、`getPartnerBarkIconUrl`、`normalizeUrgency`、`readRevealedSpoilers` / `markSpoilerRevealed`。
- **Modify**: `js/utils/image-compressor.js` — `compressImageFile` 新增可选 `preferMimeType` 参数（信号附图传 `'image/jpeg'`，影集保持默认 `'image/webp'`）。
- **Modify**: `supabase/functions/two-city-api/bark.ts` — 升级 `BarkPushOptions` 支持 `id`、`subtitle`、`icon`、`image`、`level`、`call`、`copy`、`group`；新增 `resolveBarkUrgencyParams`、`buildBarkPushBody`、`sendBarkRecall`（`{ device_key, id, delete: "1" }`）。
- **Modify**: `supabase/functions/two-city-api/signals.ts` — 扩展 `SignalDto`（`urgency`、`imagePath`、`imageUrl`、`isSpoiler`）、`mapSignalRow`、`buildSignalsQueryPath` / `buildSignalsCountPath` 支持 `includeDeletedFilter` 与 `isMissingColumnError` 检测。
- **Modify**: `supabase/functions/two-city-api/index.ts` — 接入 `POST /signals/upload-url`（私有桶 `signals/${partner}/...` 签名上传）、`POST /signals/recall`（软删 + 清 Storage + Bark `delete: "1"` 撤回通知）、`POST /signals` 支持 `urgency`（紧急模式独立 5 分钟冷却）/ `imagePath`（24h 签名 `image`）/ `isSpoiler`（隐藏正文且屏蔽 `image`）/ 自动拼装发送者实时心情 `subtitle` & 专属头像 `icon` & `copy`；`GET /sync` & `GET /signals` 过滤 `deleted_at is null`（带 `42703` 自动降级）并批量签发 1h 附图 `imageUrl`；全站推送精细分组 `group`。
- **Modify**: `js/schema.js` & `js/utils/stage3-logic.js` — `normalizeSignal` 保留 `urgency`、`imagePath`、`imageUrl`、`isSpoiler`；`computeCloudSyncFingerprint` 排除轮换的 `imageUrl`（只比对 `imagePath`）防止 10s/45s 轮询无意义重绘图片。
- **Modify**: `js/cloud.js` — 新增 `uploadSignalImage({ blob, mimeType })` 与 `recallSignal(id)`。
- **Create**: `js/modules/doodle.js` — 独立轻量手绘涂鸦弹窗组件（300×300 Canvas、4 色画笔、粗细切换、撤销、清空、导出 JPEG Blob）。
- **Modify**: `index.html`、`assets/css/main.css`、`js/modules/signals.js`、`js/app.js` — 信号台新增打扰分级选择器（🌙 轻悄悄 / 💌 普通 / 🚨 呼叫TA）+ 深夜护睡自动提示、📷 随手拍选图 + 🎨 涂鸦按钮 + 附图预览条、🙈 隐私盲盒开关、心跳墙附图点击进 Lightbox 放大、隐私盲盒磨砂刮开层、本人消息撤回（带二次确认）。
- **Modify**: `sw.js` — 升级 `CACHE_NAME` 为 `'two-city-memories-v5-m52-bark-r1'`，新增 `./js/modules/doodle.js` 与双人 PNG 头像。
- **Modify**: `tests/stage5-signal.test.mjs` — 全覆盖 M5.2 前端纯逻辑、后端 `bark.ts` / `signals.ts`、Schema 归一化与 fingerprint 稳定性的 TDD 单元测试。

---

### Task 1: M5.2 前端与后端纯逻辑（TDD）

**Files:**
- Modify: `tests/stage5-signal.test.mjs`
- Modify: `js/utils/stage5-signal-logic.js`
- Modify: `supabase/functions/two-city-api/bark.ts`
- Modify: `supabase/functions/two-city-api/signals.ts`

- [ ] **Step 1: 在 `tests/stage5-signal.test.mjs` 编写 M5.2 失败单元测试**
  覆盖：
  1. `isBeijingQuietHours` 准确判定北京时间 `23:30–07:30`（含跨零点 `23:45`、`02:15`、`07:29` 为 `true`，`07:30`、`12:00`、`23:29` 为 `false`）与 `resolveDefaultUrgency`；
  2. `extractCopyableSnippet` 自动提取高铁车次（如 `G108`、`D2921`）、4–8 位取餐/取件码提示与 URL，隐私盲盒或普通聊天不误提取；
  3. `buildBarkPushBody`（`bark.ts`）针对 `quiet` / `normal` / `urgent` 正确生成 `level` / `sound` / `call` / `id` / `subtitle` / `icon` / `image` / `copy` / `group`；在 `isSpoiler: true` 时强制隐藏正文并移除 `image` 与 `copy`；
  4. `buildBarkRecallBody`（`bark.ts`）生成 `{ device_key, id, delete: '1' }`；
  5. `buildSignalsQueryPath` & `buildSignalsCountPath`（`signals.ts`）默认带 `deleted_at=is.null` 且支持关闭降级，`isMissingColumnError` 识别 PostgREST `42703`；
  6. `normalizeState` 保留 `urgency`、`imagePath`、`imageUrl`、`isSpoiler`，且 `computeCloudSyncFingerprint` 忽略轮换的 `imageUrl` token 仅比对 `imagePath`。

- [ ] **Step 2: 运行测试确认 RED**
  Run: `node --test tests/stage5-signal.test.mjs`
  Expected: FAIL

- [ ] **Step 3: 实现 `js/utils/stage5-signal-logic.js`、`supabase/functions/two-city-api/bark.ts`、`supabase/functions/two-city-api/signals.ts`、`js/schema.js`、`js/utils/stage3-logic.js`**

- [ ] **Step 4: 运行全量单元测试确认 GREEN**
  Run: `node --test tests/*.test.mjs`
  Expected: ALL PASS

- [ ] **Step 5: 提交**
  ```bash
  git add js/utils/stage5-signal-logic.js js/schema.js js/utils/stage3-logic.js supabase/functions/two-city-api/bark.ts supabase/functions/two-city-api/signals.ts tests/stage5-signal.test.mjs
  git commit -m "feat: add stage 5 M5.2 Bark V2 payload builders, quiet-hours logic, and signal schema extensions"
  ```

---

### Task 2: 生成专属 PNG 头像、更新数据库 Schema 与升级 `two-city-api/index.ts`

**Files:**
- Create: `assets/icons/avatar-dog.png`、`assets/icons/avatar-pig.png`
- Modify: `supabase/schema.sql`
- Modify: `supabase/functions/two-city-api/index.ts`

- [ ] **Step 1: 从 `images/avatar-xjy.webp` 与 `images/avatar-jsj.webp` 裁切生成 192×192 PNG 通知头像**
  使用 `ffmpeg` 居中裁切生成 `assets/icons/avatar-dog.png` 和 `assets/icons/avatar-pig.png`，保障 iOS Bark 锁屏头像 100% 兼容。

- [ ] **Step 2: 更新 `supabase/schema.sql`**
  在 `love_signals` 区块追加 M5.2 增量列（`urgency`、`image_path`、`is_spoiler`、`deleted_at`）及活跃信号部分索引 `idx_love_signals_active_created_at`。

- [ ] **Step 3: 升级 `supabase/functions/two-city-api/index.ts`**
  - 新增 `SIGNAL_IMAGE_BARK_TTL_SEC = 86400`（24h 专供 Bark `image`）与 `URGENT_COOLDOWN_MS = 5 * 60 * 1000`（紧急呼叫 5 分钟独立冷却）；
  - 新增 `POST /signals/upload-url`：为 `signals/${partner}/sigimg_${Date.now()}_${rand}.${ext}` 签发上传地址；
  - 新增 `POST /signals/recall`：校验本人发出 → 软删除 `deleted_at` → 清理 Storage 附图（best-effort）→ 调用 `sendBarkRecall` 同步清除对方通知栏推送；
  - 升级 `POST /signals`：支持 `urgency`、`imagePath`（校验归属 `signals/${partner}/`）、`isSpoiler`；紧急呼叫执行独立 5 分钟冷却；查询发送者实时 `couple_moods` 拼装 `subtitle`；按 `sender` 传专属 PNG 头像 `icon`；非盲盒且有附图时签发 24h `image` URL；自动识别 `copy`；`group: '双城悄悄话'`；遇 `42703` 自动降级写入基础列不崩；
  - 升级 `GET /sync` 与 `GET /signals`：默认叠加 `deleted_at=is.null`（带 `42703` 自动降级），对含 `imagePath` 的信号批量调用 `batchSignPhotoUrls` 注入 1h `imageUrl`；
  - 细化全站 Bark 推送 `group` 与发送者专属 `icon`（影集→`双城影集`、来信/胶囊→`双城信箱`、纪念日→`双城纪念日`、心情/心愿/见面→`双城动态`）。

- [ ] **Step 4: 验证 TypeScript 语法剥离与全量单测**
  Run: `node --test tests/*.test.mjs` + TS strip check
  Expected: ALL PASS

- [ ] **Step 5: 提交**
  ```bash
  git add assets/icons/avatar-dog.png assets/icons/avatar-pig.png supabase/schema.sql supabase/functions/two-city-api/index.ts
  git commit -m "feat: upgrade two-city-api with Bark V2 urgency, lock-screen images, spoiler mode, and recall"
  ```

---

### Task 3: 前端图片 JPEG 压缩支持、独立涂鸦组件与 CloudBridge 接口

**Files:**
- Modify: `js/utils/image-compressor.js`
- Modify: `js/cloud.js`
- Create: `js/modules/doodle.js`

- [ ] **Step 1: 升级 `js/utils/image-compressor.js`**
  支持可选 `{ preferMimeType: 'image/jpeg' | 'image/webp' }`（默认维持 `'image/webp'` 不影响影集；信号附图传 `'image/jpeg'` 保证 iOS Bark 通知附件 100% 兼容）。
- [ ] **Step 2: 升级 `js/cloud.js`**
  新增 `uploadSignalImage({ blob, mimeType })` 与 `recallSignal(id)`。
- [ ] **Step 3: 新增 `js/modules/doodle.js`**
  实现 `#doodleModal` 手绘涂鸦画板（300×300 高清 2x DPI Canvas、4 色画笔、细/粗笔触、撤销、清空、导出 JPEG Blob 与预览 DataURL，完整支持触屏与鼠标 Pointer Events）。
- [ ] **Step 4: 语法校验并提交**
  ```bash
  git add js/utils/image-compressor.js js/cloud.js js/modules/doodle.js
  git commit -m "feat: add JPEG compression mode, CloudBridge signal upload/recall, and doodle canvas module"
  ```

---

### Task 4: 信号台 M5.2 完整 UI 升级与 PWA 缓存更新

**Files:**
- Modify: `index.html`
- Modify: `assets/css/main.css`
- Modify: `js/modules/signals.js`
- Modify: `js/app.js`
- Modify: `sw.js`

- [ ] **Step 1: 更新 `index.html` 与 `assets/css/main.css`**
  - `#signalComposeForm` 内新增紧凑工具条：
    - 左侧：`📷 随手拍`、`🎨 涂鸦`、`🙈 隐私盲盒` 切换胶囊
    - 右侧：打扰分级三档分段胶囊（`🌙 轻悄悄` / `💌 普通` / `🚨 呼叫TA`）
    - 深夜护睡微提示条 `#signalQuietHint`（23:30–07:30 自动显示）
    - 待发送附图预览条 `#signalAttachmentPreview`（缩略图 + 尺寸 + 清除按钮）
  - 新增轻量化涂鸦画板弹窗 `#doodleModal`
  - 新增样式：打扰模式激活态（静默蓝紫 / 普通琥珀 / 紧急玫红）、隐私盲盒鎏金磨砂遮罩 `.signal-spoiler-veil`、撤回确认按钮微样式。

- [ ] **Step 2: 升级 `js/modules/signals.js` 与 `js/app.js`**
  - 接收 `{ onOpenPhoto }`（复用 `gallery.openLightbox` 点击心跳墙附图直接大图预览）与 `doodleCtrl`；
  - 深夜自动默认 `urgency = 'quiet'` 并展示护睡提示；选 `🚨 呼叫TA` 发送前弹轻确认防止误触吵到对方；
  - 支持附带随手拍或涂鸦发送（无文字也可发图），乐观展示本地预览图并在云端回传后更新；
  - 心跳墙卡片渲染：
    - 显示打扰标签（🌙 轻悄悄 / 🚨 呼叫）；
    - 对隐私盲盒消息：接收方未揭晓前显示磨砂刮刮遮罩（点击揭晓并持久化本地已揭晓集合），发送方直接可看并带 `🙈 隐私推送` 标记；
    - 本人发出的消息显示「撤回」按钮（二次确认后调用 `cloud.recallSignal(id)`，乐观移除并同步清理对方手机 Bark 通知）；
    - 点击消息附图直接打开全屏 Lightbox。
  - `app.js` 接入 `initDoodleModule`、`Esc` 关闭涂鸦弹窗，并把 `onOpenPhoto` 传给 `initSignalsModule`。

- [ ] **Step 3: 更新 `sw.js`**
  更新 `CACHE_NAME` 为 `'two-city-memories-v5-m52-bark-r1'`，将 `./js/modules/doodle.js`、`./assets/icons/avatar-dog.png`、`./assets/icons/avatar-pig.png` 加入 `CORE_ASSETS`。

- [ ] **Step 4: 提交**
  ```bash
  git add index.html assets/css/main.css js/modules/signals.js js/app.js sw.js
  git commit -m "feat: add M5.2 urgency selector, photo/doodle attachments, spoiler veil, and recall UI"
  ```

---

### Task 5: 完整回归验证（单测 + 语法 + 浏览器交互实测）

- [ ] **Step 1: 全量单测与语法检查**
  Run: `node --test tests/*.test.mjs` + 全量 `js/**/*.js` 与 Edge Function TS 剥离校验
- [ ] **Step 2: 本地浏览器端到端实测**
  验证信号台工具条（打扰分级切换、隐私盲盒开关、涂鸦画板弹窗绘制与生成预览、无控制台报错）与桌面/移动端响应式排版整洁。
