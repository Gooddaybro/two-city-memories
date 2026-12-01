# 双城约会纪念册 · 第五阶段（双城信号台 × Bark 深度升级与全站体验演进）开发规划与设计规范

- **日期**：2026-12-01
- **前置基线**：第四阶段 AI 助手 + 入场封面合并版（`bfd9b47`）
- **核心目标**：围绕两人最高频使用的**「双城信号台 → Bark 推送至对方 iPhone」**核心链路做系统级升级——先彻底解决当前「仅显示 25 条历史消息」等真实痛点，再分阶段榨干 Bark iOS 原生能力、把单向信号墙进化为轻量双人对话闭环，并补齐全站双端同步短板与高粘性异地恋互动玩法。
- **研发策略**：严格按 **M5.1 → M5.5 五个可独立上线、独立验收的里程碑** 逐步推进；每个里程碑单独走「细化计划 → 编写单测与实现 → 真机 Bark 实测 → 合并部署」闭环，不一次性大爆炸改动。

---

## 1. 现状诊断：为什么当前只能看 25 条，以及核心体验断点

结合线上真实使用反馈（渐姝君实测反馈：“宝宝这只能看25条木 之前滴呢😨”）与代码全量排查，梳理出以下根因与痛点：

### 1.1 「25 条消息上限」与字数截断的 5 处源码根因

> **重要定心丸**：更早的消息**没有被删除**，全部完好保存在 Supabase Postgres 的 `public.love_signals` 表中，只是在读取、缓存和前端渲染层被多处硬编码截断了。

| 位置 | 现状代码 | 造成的问题 |
| :--- | :--- | :--- |
| `supabase/functions/two-city-api/index.ts` (L587) | `love_signals?select=*&order=created_at.desc&limit=25` | `/sync` 永远只吐最近 25 条，更早记录前端根本拿不到 |
| `js/modules/signals.js` (L196) | `const limit = wallExpanded ? 20 : 3;` | 即便拉了 25 条，展开后最多也只渲染 20 条 |
| `js/modules/signals.js` (L381) & `js/modules/assistant.js` (L605) | `draft.signals = draft.signals.slice(0, 30);` | 本地乐观更新强行把数组截断为 30 条 |
| `js/utils/stage3-logic.js` (L320–336) | `computeSignalStats(signals)` 直接用前端数组长度算 `total` / `weekly` | 导致右上角徽章永远卡死在「本周 25 次 · 共 25 次」 |
| `index.html` (L213) / `signals.js` (L366) / `schema.js` (L229) / `two-city-api` (L888) / `two-city-agent` (L462) | 输入框 `maxlength="60"`，前端截 60 字，后端与 AI 卡片截 80 字 | 稍微多说两句悄悄话就会被直接截断 |

### 1.2 高频互动与全站的其他核心短板

1. **点开 Bark 通知会被入场封面拦住**：`two-city-api` 里 Bark 的 `url` 固定跳转网站根目录（无 `#hash`），而 `js/modules/entrance.js` 仅在存在 `location.hash` 时跳过封面弹窗，导致每次锁屏点通知都要多点一次“进入纪念册”才能回抱或回消息。
2. **双人同时在线互动延迟偏大**：`js/cloud.js` 采用固定 45 秒轮询，互发消息时缺少即时感。
3. **Bark 原生能力利用率不足 30%**：当前只传了 `title / body / sound / group / icon / url`，未启用 `image`（锁屏看图）、`subtitle`（双城上下文）、`level / call / volume`（打扰分级与防吵醒）、`id / delete`（消息撤回同步清通知）、`copy`（快捷复制）等核心能力。
4. **单向广播墙缺少对话闭环**：收到消息只能点一次固定「🫂 回抱」，无法引用回复、无法多表情轻回应、不知道对方是否已看、无法撤回发错的消息。
5. **部分旧模块未上云导致双端割裂**：`tickets.js`（车票增删与检票）和 `couple.js`（双人档案、生日、大事记）目前仅存 `localStorage`，一端修改后另一端看不到，且修改生日不会联动服务端定时提醒表 `couple_settings`。

---

## 2. 总体演进路线图（M5.1 ~ M5.5）

```mermaid
flowchart TD
    M51["M5.1 高频体验止痛包\n破除25条限制 + 游标分页 + 字数放宽\n+ Bark深链跳封面 + 活跃期快同步"]
    M52["M5.2 Bark 原生能力拉满\n打扰分级/深夜静默 + 锁屏随手拍看图\n+ 撤回同步删通知 + 防社死盲盒 + 专属头像"]
    M53["M5.3 心跳墙进化为轻量对话闭环\n引用回复 + 气泡流 + 多表情回应\n+ 已读回执 + 自定义暗号 + 定时小纸条"]
    M54["M5.4 iOS 快捷指令极速触达\n锁屏/桌面一键发消息直达心跳墙与Bark"]
    M55["M5.5 全站短板补齐 & 高粘性新玩法\n车票/档案/大事记上云 + 心愿带图打卡\n+ 每日一问盲答 / 情侣任务积分券"]

    M51 --> M52 --> M53 --> M54 --> M55
```

| 里程碑 | 定位 | 核心收益 | 预估改动范围 |
| :--- | :--- | :--- | :--- |
| **M5.1** | 止痛与提速（**首选立刻做**） | 找回全部历史消息、真实计数、长文案不再截断、点 Bark 0.5 秒直达消息、聊天同步更快 | `two-city-api`、`two-city-agent`、`schema.js`、`stage3-logic.js`、`cloud.js`、`signals.js`、`entrance.js`、`index.html`、`schema.sql` |
| **M5.2** | Bark 体验质变 | 锁屏直接看对方刚拍的照片（自建版 Locket）、深夜不吵醒/紧急能叫醒、发错可撤回通知、实验室防社死 | `two-city-api`、`signals.js`、`image-compressor.js`、`schema.sql`、新增 `assets/icons/avatar-*.png` |
| **M5.3** | 轻量双人对话闭环 | 从单向留言变成有来有回的私密传呼室，支持引用回复、贴纸回应、已读状态、自定义暗号与轻量定时纸条 | `two-city-api`、`signals.js`、`cloud.js`、`schema.sql`、定时触发器 |
| **M5.4** | 零入口极速互撩 | 不开浏览器也能在 iPhone 锁屏/桌面一键给对方发悄悄话并写入纪念册 | `two-city-api` 轻量兼容 + 快捷指令配置文档 |
| **M5.5** | 全站无短板 & 长期粘性 | 双端数据 100% 统一；引入高 Star 情侣站验证过的长期留存玩法 | `tickets.js`、`couple.js`、`wishlist.js` + 新模块（每日一问 / 积分券） |

---

## 3. 分里程碑详细设计

---

### Milestone 5.1：高频体验止痛包（破除 25 条限制 + 深链直达 + 畅所欲言 + 活跃快同步）

> **目标**：把当前用得最多但最硌手的问题一次清零，**零破坏向后兼容**现有所有数据。

#### 3.1.1 彻底放开 25 条限制：游标分页 + 服务端精确统计
- **设计原则**：不能直接改成 `limit=10000` 一把全拉（随着以后存到几千条会拖慢首屏），而是采用 **「首屏最新 30 条 + 服务端精确总数 + 游标分页加载全部历史 + 搜索筛选」**，既保证秒开，又能无限翻到第一条消息。
- **数据库索引**（追加到 `supabase/schema.sql`）：
  ```sql
  create index if not exists idx_love_signals_created_at
    on public.love_signals (created_at desc);
  ```
- **后端 API 改造**（`supabase/functions/two-city-api/index.ts`）：
  1. **`GET /sync` 增强**：
     - `love_signals` 默认返回最新 `30` 条（`limit=30`），同时通过 PostgREST `HEAD + Prefer: count=exact` 高效查询两条精确计数（零正文传输）：
       - `signalStats.total`：全库 `love_signals` 总行数（M5.2 引入软撤回 `deleted_at` 字段后自动叠加 `deleted_at is null` 过滤）
       - `signalStats.weekly`：近 7 天内 `created_at >= now() - 7d` 的总行数
       - `signalStats.hasMore`：`total > signals.length`
     - 返回 JSON 新增 `signalStats: { total, weekly, hasMore }`。
  2. **新增分页与检索接口 `GET /signals`**（需 HMAC 鉴权）：
     - 查询参数：
       - `before`（可选 ISO 时间戳）：游标，查询 `created_at < before` 的更早记录
       - `limit`（可选，默认 `30`，上限 `50`）
       - `from`（可选 `'beijing' | 'lyg'`）：按发送者筛选
       - `q`（可选字符串，最长 30 字）：按正文/标签模糊检索（`note.ilike.*q*` 或 `label.ilike.*q*`）
     - 返回：`{ ok: true, signals: [...], hasMore: boolean, nextCursor: string | null, totalMatched?: number }`。
- **前端防丢合并策略**（`js/utils/stage3-logic.js`、`js/cloud.js`、`js/modules/signals.js`）：
  1. **移除硬编码截断**：
     - 删除 `signals.js` 里 `wallExpanded ? 20 : 3` 的 20 条上限（展开后渲染当前已加载全部条数，默认收起展示最新 5 条，展开后可无限点「加载更早的回忆」）。
     - 删除 `signals.js` 和 `assistant.js` 里 `draft.signals = draft.signals.slice(0, 30)` 的本地截断。
  2. **静默同步不冲掉已加载的历史页**：
     - 改造 `applyCloudSyncDraft`：当 `/sync` 拉回最新 30 条时，与本地已加载的更早历史做 **按 `id` 去重合并**（最新 30 条覆盖同 `id` 的状态字段如 `huggedBack`，同时保留 `createdAt` 早于本页最旧一条的已翻页记录），并更新 `store.signalStats`。
  3. **真实统计展示**：
     - 右上角优先显示服务端返回的 `signalStats.weekly` 与 `signalStats.total`（本地离线模式回退 `computeSignalStats(signals)`）。
     - 心跳墙支持**全历史面板模式（展开后可点“加载更多”、按“全部 / 小狗 / 小猪”筛选、按关键词搜回忆）**，本地 `localStorage` 仅持久化最近 60 条缓存避免撑爆配额，历史页按需从云端拉取。

#### 3.1.2 放宽消息字数限制（60 字 → 300 字）
- 前端输入区由单行 `<input maxlength="60">` 升级为**自适应高度多行输入区 `<textarea maxlength="300">`**（支持桌面 `Enter` 发送 / `Shift+Enter` 换行，移动端正常换行点按钮发送，超过 200 字显示轻字数角标 `215/300`）。
- 全链路统一放宽上限至 **300 字**：
  - `js/modules/signals.js`、 `js/schema.js`（`normalizeSignal`）、`supabase/functions/two-city-api/index.ts`（`POST /signals`）。
  - 同步放宽 Stage 4 AI 助手动作卡片：`two-city-agent/index.ts`、`stage4-agent-logic.js`、`assistant.js` 里的 `send_signal.note` 上限同步为 `300` 字。
- Bark 通知栏正文预览仍控制在安全长度（≤ 240 字，超长末尾补 `…（点开看全文）`），避免触发 Apple APNs 单包大小限制。

#### 3.1.3 Bark 精准深链直达 + 自动跳过开场封面
- **统一构造深链**（`two-city-api/index.ts`）：
  - 扩展 `pushBarkToTarget(target, options)`，支持自定义 `url` 锚点：
    - 发消息 / 回抱 → `${cleanUrl}#signal?sid=${encodeURIComponent(signalId)}`
    - 心情更新 → `${cleanUrl}#about`
    - 上传合影 → `${cleanUrl}#gallery`
    - 心愿更新 → `${cleanUrl}#checklist`
    - 双城长信 / 时光胶囊 → `${cleanUrl}#letters`
- **前端路由承接**：
  - `entrance.js` 已有 `if (location.hash) return;` 会自动跳过开场封面；进一步补充：当 hash 为 `#signal?...` 时，自动平滑滚动到 `#signalBaseCard`、若目标 `sid` 在当前列表中则**高亮闪烁 2 秒**、若不在当前前 5 条则自动展开心跳墙定位，并聚焦消息输入框方便直接回复。

#### 3.1.4 活跃期动态高频同步
- `js/cloud.js` 引入**两档自适应轮询**：
  - **活跃模式（10 秒）**：刚发送消息、刚点击回抱、刚从 Bark 深链进入页面、或刚切回前台后的 **3 分钟内**，自动按 10 秒轮询拉取新动态。
  - **常规模式（45 秒）**：3 分钟无互动操作后自动平滑回落到 45 秒省电省流量；页面隐藏时照旧暂停轮询，恢复可见立刻同步一次。

---

### Milestone 5.2：Bark iOS 原生能力拉满（打扰分级 + 锁屏看图 + 撤回同步 + 防社死盲盒）

> **目标**：把 Bark V2 API 的高价值参数全部产品化，让每一次锁屏提醒都既有温度又懂分寸。

#### 3.2.1 统一 Bark V2 推送构建器（`pushBarkToTarget` 升级）
将 `two-city-api/index.ts` 的 `pushBarkToTarget` 升级为结构化参数对象，支持以下 Bark 原生能力：

| Bark 参数 | 在本项目中的产品用法 |
| :--- | :--- |
| `title` | 主标题（发送者身份 + 场景标签） |
| `subtitle` | 副标题：注入双城实时上下文（如 `北京 · 实验室搬砖中` 或 `来自连云港的悄悄话`） |
| `body` | 推送正文（支持隐私盲盒模式下替换为“点开刮开查看”） |
| `icon` | 专属发送者头像（`assets/icons/avatar-dog.png` / `avatar-pig.png`，静态托管永不过期） |
| `image` | 附带随手拍/涂鸦的私有桶 **24 小时短期签名 URL**，iPhone 锁屏下拉直接预览大图 |
| `level` | `passive`（轻悄悄不亮屏）/ `active`（普通）/ `timeSensitive`（时效突破摘要）/ `critical`（紧急穿透静音，需用户在 Bark App 授权） |
| `sound` & `call` & `volume` | 不同场景独立提示音；紧急呼叫模式传 `call: "1"` 连续响铃 30 秒 |
| `group` | 精细分组：`双城悄悄话` / `双城纪念日` / `双城影集` / `双城信箱`，通知中心按类折叠不互相淹没 |
| `url` | 精准页面深链（跳过开场封面直达对应卡片） |
| `id` & `delete` | 发送时传入 `id: signal.id`；撤回消息时发送 `{ device_key, id: signal.id, delete: "1" }` 同步清除对方通知栏提醒 |
| `copy` | 识别到高铁车次/取餐码/链接或用户勾选“可快捷复制”时填充，点通知一键复制 |

#### 3.2.2 四个高频场景功能设计
1. **打扰分级选择器 + 深夜护睡智能切换**
   - 发送按钮旁提供紧凑模式切换胶囊（默认记忆或按时段自动选）：
     - `💌 普通`（默认 `timeSensitive` + `bell`）
     - `🌙 轻悄悄`（`passive` + `silence`，不亮屏不响铃）
     - `🚨 呼叫TA`（`call: "1"` + `alarm`，前端二次确认 + 服务端独立 **5 分钟冷却** 防误触）
   - **深夜温柔提醒**：北京时间 `23:30–07:30` 打开输入框时，默认提示“深夜啦，已切为轻悄悄不吵醒 TA”，用户可手动切回普通/呼叫。
2. **锁屏随手拍 & 简笔涂鸦（自建版 Locket）**
   - 输入框左侧新增「📷 附图」按钮（复用现有 `js/utils/image-compressor.js` 压缩为 WebP ≤ 400KB，上传至 `couple-photos` 私有桶 `signals/${partner}/${id}.webp` 路径）与「🎨 涂鸦」（极简 300×300 Canvas 4 色画笔，导出 WebP 上传）。
   - `love_signals` 新增 `image_path text` 字段：
     - 推 Bark 时服务端签发 **24 小时临时 URL** 填入 `image`（保证手机短时离线后仍可下载预览）。
     - 网页端 `/sync` 与 `/signals` 批量签发 1 小时临时 URL，在心跳墙内直接展示圆角缩略图，点击可放大进现有 Lightbox 预览。
3. **🙈 实验室/课题组防社死「隐私盲盒纸条」**
   - 发消息时可勾选「🙈 隐藏锁屏正文」（`is_spoiler boolean default false`）。
   - 推送给 Bark 时正文自动替换为 `🔒 发来一张神秘刮刮纸条，点开纪念册刮开查看~`（同时屏蔽 `image` 避免大图社死）。
   - 心跳墙中该消息覆有鎏金磨砂遮罩，对方轻点/刮开后揭示正文与图片（本地记住已刮开状态）。
4. **消息撤回（双向同步清通知）**
   - 本人发出后可点击「撤回」（建议 10 分钟内可撤回，或随时可删自己发的消息）。
   - 服务端软删除（`deleted_at timestamptz`）并立刻向对方设备发一条 Bark `delete: "1"` 指令，将对方通知中心的推送同步移除。

#### 3.2.3 数据库增量迁移（M5.2）
```sql
alter table public.love_signals
  add column if not exists urgency text not null default 'normal' check (urgency in ('quiet', 'normal', 'urgent')),
  add column if not exists image_path text,
  add column if not exists is_spoiler boolean not null default false,
  add column if not exists deleted_at timestamptz;
```

---

### Milestone 5.3：心跳墙进化为「轻量双向对话闭环」

> **目标**：解决目前“只能回抱不能接话、不知道看没看、快捷按钮写死”的问题，把信号台升级成真正顺手的双城微传呼室。

1. **引用回复 & 轻量气泡流视图**
   - `love_signals` 新增 `reply_to_id text references public.love_signals(id) on delete set null`。
   - 每条消息增加「↩ 回复」按钮，点击后在输入框上方弹出被引用消息摘要条；发出后 Bark 推送的 `subtitle` 自动显示 `回复：${原消息前20字}`，心跳墙中展示引用块，点击引用块可跳转原消息。
   - 心跳墙支持一键切换「时间轴卡片视图 / 双人左右气泡视图」（我方靠右、对方靠左，更符合高频聊天直觉）。
2. **多表情轻回应（Tapback Reactions）**
   - `love_signals` 新增 `reactions jsonb not null default '[]'::jsonb`（结构：`[{ emoji, by, at }]`），完全兼容现有 `hugged_back` 字段（点击 `🫂` 自动同步更新 `hugged_back = true`）。
   - 支持快速贴 `🫂` `💓` `🥹` `😂` `🍜` `🔥`，点完以 `passive`（或轻提示音 `glass`）推送通知，不打断工作流。
3. **👀 自动已读回执**
   - `love_signals` 新增 `read_at timestamptz`。
   - 当对方展开/浏览心跳墙并调用 `POST /signals/read`（或在打开页面看到未读消息后自动上报最新已读时间戳），服务端批量标记发给该身份的未读消息 `read_at = now()`，前端在本人发出的消息右下角显示温柔状态：`已送达 → 👀 已读 14:22 → 🫂 已回抱`。
4. **自定义常用快捷暗号（云端双端同步）**
   - 新增表 `public.signal_presets`（或存在 `couple_settings.custom_presets jsonb`），初始保留现有 4 个默认暗号，允许两人在弹窗中自由添加/编辑/排序专属高频暗号（最多 8 个，如“实验救命”“到宿舍报平安”“快看微信”“想吃烧烤”），并可为每个暗号指定默认打扰模式与提示音。
5. **轻量「定时小纸条」**
   - 区别于隆重的火漆时光胶囊，在发送栏提供「⏰ 定时送达」选项（快捷预设：`30分钟后`、`1小时后`、`今夜23:00`、`明早08:00` 或自定义时间）。
   - 新增 `scheduled_signals` 表（含 `deliver_at timestamptz`、`status in ('pending','sent','cancelled')`），到点后自动写入 `love_signals` 并触发 Bark 推送；送达前可在发件人端查看“待投递纸条”并随时取消。
   - **定时触发机制选型**：优先使用 **Supabase `pg_cron` + `pg_net`**（每 5 分钟精准触发一次 `POST /cron/scheduled-signals`，延迟 ≤ 5 分钟、零 GitHub Actions 调度漂移）；若未开启 `pg_cron`，回退至 GitHub Actions 定时任务兜底。

---

### Milestone 5.4：极速触达 — iPhone 快捷指令（Shortcuts）锁屏一键直发

> **目标**：彻底消除“想发一句话还得打开浏览器”的摩擦，让双城信号台变成真正挂在 iPhone 锁屏上的情侣对讲机。

1. **专用轻量 Token / 接口兼容**
   - `two-city-api` 现有 `POST /signals` 本身就支持标准 `Authorization: Bearer <token>` + JSON Body。
   - 新增一个仅限已认领用户在设置抽屉里手动点击生成的**「iOS 快捷指令专属密钥」**（或在 `auth` 中支持长期可吊销的 `shortcut_tokens` 表，单独一键重置不影响网页端登录），避免把网页端 90 天滚动 Token 硬编码进手机快捷指令里过期失效。
   - 接口兼容精简入参：`{ "note": "刚出实验室，想你了", "urgency": "normal", "presetId": "custom" }` 即可直接落库 + 推 Bark。
2. **开箱即用配置引导**
   - 在网站「认领身份 / 设置」弹窗中新增「📱 配置 iPhone 锁屏快捷发消息」卡片，提供一键复制 API 地址、Token 及 4 步图解说明：
     - 快捷指令 1：**「给小狗/小猪发纸条」**（点锁屏小组件 → 弹出系统输入框 → 自动发到心跳墙 + 对方 Bark 响起）
     - 快捷指令 2：**「一键想你 🐾」**（零输入，点一下直接发预设暗号）

---

### Milestone 5.5：全站短板补齐 & 高 Star 情侣站高粘性新玩法

> **目标**：把站内剩下的“本地孤岛数据”全面打通上云，再按兴趣挑选 1~2 个高复访玩法。

#### 5.5.1 全站云端同步补齐（消除双端割裂）
- **车票足迹上云**（`public.couple_tickets`）：`tickets.js` 的新增车票、检票盖章动画、删除操作全部接入 Supabase 同步，检票时顺手给对方推一条温馨 Bark（`🚄 小狗检票登上了 Gxxx 次列车，正在奔赴连云港！`）。
- **双人档案与大事记上云**（`public.couple_milestones` + `couple_settings.profiles jsonb`）：`couple.js` 编辑档案、修改生日、新增大事记双端同步；修改双方生日时**自动同步写入 `couple_settings.beijing_birthday / lyg_birthday`**，让每日 9 点 Bark 提醒始终保持准确。

#### 5.5.2 心愿清单升级「带图打卡墙」（借鉴 `Brave` / `LikeGirl`）
- `wishes_sync` 新增 `photo_id text` 与 `memory_note text` 字段。
- 勾选完成一个心愿时，弹出轻量庆祝卡片：可选关联一张云端影集照片（或现场随手拍一张）并写一句完成感想，已完成心愿会变成带拍立得缩略图的打卡墙卡片。

#### 5.5.3 两个备选高粘性异地恋模块（届时二选一或依次上）
- **玩法 A：每日一问 · 双人盲答（借鉴 Paired / Agapé）**
  - 每天解锁一道关于彼此的轻松小问题（内置 100+ 异地恋/研途专属题库 + AI 小邮差可出题）。
  - **核心机制**：只有等小狗和小猪**双方都提交回答后，服务端才同时解锁对方的答案**并互相 Bark 提醒揭晓；单方提交时仅轻提醒对方“TA 已经写好今日答案，等你揭晓”。
- **玩法 B：小狗 & 小猪心愿任务积分券（借鉴 `shop-task-forlovers`）**
  - 双方互发日常轻任务（如“今晚 12 点前睡觉 +10分”“拍一张今日晚霞 +5分”），攒积分在专属小卖部兑换彼此定制的实体/见面券（如“见面捏肩 20 分钟券”“无条件原谅一次券”“指定下顿大餐券”），兑换后自动推 Bark 通知对方核销。

---

## 4. 模块边界与工程约束

为避免单文件继续膨胀（`index.html` 已 1244 行、`two-city-api/index.ts` 已 1099 行），第五阶段开发遵守以下边界约定：

1. **后端按领域拆文件**：`supabase/functions/two-city-api/` 下新增子模块（如 `bark.ts` 专门封装 Bark V2 推送与撤回、`signals.ts` 专门处理分页/计数/回执/定时纸条），`index.ts` 保持清晰的路由分发职责。
2. **前端纯逻辑可单测**：所有分页合并算法、深度链接解析、深夜护睡判定、Bark payload 构造统一放在 `js/utils/stage5-signal-logic.js`，配套 `tests/stage5-signal.test.mjs` 使用 `node --test` 验证。
3. **隐私与安全底线不变**：
   - 所有新增表一律启用 RLS 且仅授权 `service_role`，严禁开放 `anon` 直写。
   - 信号附图复用私有桶 `couple-photos`，外人无权直链访问；仅对已鉴权请求签发临时 URL。
   - 任何涉及 Bark `critical` / `call=1` 的强打扰推送必须有独立服务端限流（≥ 5 分钟冷却），防止异常循环轰炸手机。
4. **PWA 缓存同步更新**：每次前端发版同步递增 `sw.js` 的 `CACHE_NAME` 并把新增 JS/CSS/图标加入 `CORE_ASSETS`。

---

## 5. 验收清单（按里程碑逐个勾选）

- **M5.1 验收**：
  - [ ] 打开双城信号台能看到**超过 25 条**的全部历史消息（包含之前以为“不见了”的早期记录）
  - [ ] 右上角「本周 X 次 · 共 Y 次」显示数据库真实总数，不再卡在 25
  - [ ] 点击“加载更早的回忆”流畅翻页，且后台 10 秒/45 秒自动同步不会冲掉已翻出来的历史消息
  - [ ] 单条消息支持输入 200~300 字多行文案不再被截断
  - [ ] iPhone 锁屏点击 Bark 推送可直接跳过开场封面，自动定位到对应消息并聚焦输入框
- **M5.2 验收**：
  - [ ] 切换「轻悄悄 / 普通 / 呼叫TA」三档在真机 iPhone 上实测声音与亮屏行为符合预期
  - [ ] 发一张随手拍照片，对方 iPhone 锁屏下拉通知直接预览清晰大图
  - [ ] 勾选「隐私盲盒」后锁屏不泄露正文，进网页轻点刮开可见
  - [ ] 发出的消息点击撤回后，对方手机通知栏对应推送同步消失
- **M5.3 验收**：
  - [ ] 支持引用回复、切换气泡视图、多表情贴纸回应、显示对方已读时间
  - [ ] 支持自定义常用快捷暗号并双端同步
  - [ ] 设定一条定时小纸条，到点自动写入心跳墙并推达对方 Bark
- **M5.4 验收**：
  - [ ] iPhone 锁屏点击快捷指令输入一句话，无需打开网页即可落库并让对方收到 Bark
- **M5.5 验收**：
  - [ ] 车票与大事记在一端修改后，另一端自动同步；生日更新联动每日提醒
  - [ ] 完成心愿可关联合影展示；选定的新互动模块完整可用
