# iPhone 锁屏快捷指令一键直发配置手册（M5.4）

不想每次发消息都打开 Safari 浏览器？按照本手册花 **2 分钟**配置 Apple 自带「快捷指令（Shortcuts）」，就能在 **iPhone 锁屏小组件 / 桌面图标 / Action Button / 轻点背面 / Siri** 里一键给对方发双城纸条，实时写入「双城心跳墙」并推送 Bark 到对方手机！

---

## 安全设计说明

- **一人一把专属密钥（`tcsk_` 前缀）**：小狗（许金阳）和小猪（渐姝君）各自在站内生成独立密钥，互不干扰。
- **最小权限隔离**：`tcsk_` 密钥**只能调用发信号接口**（`POST /signals/quick`），无法读取 `/sync`、相册、长信、时光胶囊或修改配置。
- **云端不存明文**：数据库仅保存密钥的 SHA-256 哈希，且随时可在站内点击「重置新密钥」或「停用吊销」，旧密钥立即作废。

---

## 第一步：在双城纪念册里生成专属密钥

1. 打开「双城约会纪念册」网页，确认右上角已认领你的身份（🐶 许金阳 或 🐷 渐姝君）。
2. 在「💌 双城信号台」右上角点击 **`📱 快捷指令`**（或点右上角身份头像 → `📱 配置 iPhone 锁屏快捷指令`）。
3. 点击 **`✨ 生成专属密钥`**，立即复制生成的完整 `tcsk_...` 密钥（完整明文仅展示这一次）。
4. 同时复制弹窗中显示的 **快捷直发接口地址**（形如 `https://<项目>.supabase.co/functions/v1/two-city-api/signals/quick`）。

> 如果是首次启用 M5.4，请先在 Supabase Dashboard → SQL Editor 执行一次 `shortcut_tokens` 建表 SQL（见文末附录）。

---

## 第二步：在 iPhone 创建快捷指令（推荐做 2 个）

### 方案 A：「💬 发双城纸条」（锁屏点一下弹窗打字直发）

适合日常随时想到一句话就发给 TA：

1. 打开 iPhone 自带 **快捷指令（Shortcuts）** App，点右上角 **`+`** 新建，改名为 `给小猪发纸条`（或 `给小狗发纸条`）。
2. **动作 1 —「请求输入」**：
   - 搜索并添加 **`请求输入（Ask for Input）`**；
   - 输入类型保持 **`文本`**；
   - 提示语改为：`想对 TA 说点什么？`。
3. **动作 2 —「获取 URL 内容」**：
   - 搜索并添加 **`获取 URL 内容（Get Contents of URL）`**；
   - URL 粘贴第一步复制的接口地址；
   - 点击右侧小箭头展开详细选项：
     - **方法（Method）**：选 **`POST`**
     - **请求体（Request Body）**：选 **`JSON`**
     - 点「添加新字段」，依次添加 3 个文本字段：
       | 键（Key） | 类型 | 值（Value） |
       | --- | --- | --- |
       | `token` | 文本 | 粘贴你的 `tcsk_...` 专属密钥 |
       | `note` | 文本 | 点输入框上方变量栏，选择 **`提供的输入（Provided Input）`** |
       | `urgency` | 文本 | `auto`（白天正常响铃，北京时间 23:30–07:30 自动静默护睡） |
4. **动作 3 & 4 — 展示送达回执**（强烈推荐）：
   - 添加 **`从词典获取值（Get Dictionary Value）`**：键填 `message`，词典会自动承接上一步的「URL 的内容」；
   - 添加 **`显示通知（Show Notification）`**（或「显示提醒」）：内容选择上一步的 **`词典值`**。
5. 点右下角 ▶ 试运行一次！看到通知弹出 `💌 已发给小猪（Bark 已送达）` 即大功告成。

> **小技巧（进阶鉴权方式）**：如果不希望把 `token` 放在 JSON Body 里，也可以改放到「头部（Headers）」中，键填 `X-Shortcut-Token`，值填你的 `tcsk_...` 密钥，接口两种方式都支持。

---

### 方案 B：「🐾 零输入一键想你」（点一下直接发送，不弹窗）

适合走路、坐地铁、通勤时单手 0.5 秒戳一下对方：

1. 新建快捷指令，改名为 `想你啦`（或任意暗号名）。
2. 直接添加 **`获取 URL 内容`** → URL 同上 → 方法 **`POST`** → 请求体 **`JSON`**：
   | 键（Key） | 类型 | 值（Value） |
   | --- | --- | --- |
   | `token` | 文本 | 粘贴你的 `tcsk_...` 专属密钥 |
   | `preset` | 文本 | `miss`（想你） / `eat`（干饭） / `hug`（充能） / `night`（晚安），也支持你在站内自定义暗号的中文标签！ |
   | `urgency` | 文本 | `auto`（需要紧急响铃 30 秒可单独建一个填 `urgent`，带 5 分钟冷却保护） |
3. 同样加上「从词典获取值（`message`）」+「显示通知」即可。

---

## 第三步：放到锁屏 / 桌面 / 灵动操作按钮

- **iPhone 锁屏小组件（最推荐）**：长按锁屏界面 → 点「自定义」→ 点锁屏时间下方小组件栏 → 搜索「快捷指令」→ 选择刚才创建的快捷指令。
- **主屏幕图标**：在快捷指令卡片右上角 `•••` → 底部分享按钮 →「添加到主屏幕」，还可以换上你们的合影做图标！
- **iPhone 15 Pro / 16 系列操作按钮**：设置 → 操作按钮 → 快捷指令 → 选中「给 TA 发纸条」。
- **轻点背面两下**：设置 → 辅助功能 → 触控 → 轻点背面 → 轻点两下 → 选中你的快捷指令。
- **Siri 语音触发**：直接喊「嘿 Siri，给小猪发纸条」，Siri 会追问你想说什么并自动发送！

---

## 支持的可选 JSON 字段一览

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `token` | 是（或放 Header） | 你的 `tcsk_...` 专属密钥 |
| `note` | `note` 与 `preset` 二选一 | 纸条正文（最多 300 字，支持换行） |
| `preset` | `note` 与 `preset` 二选一 | 暗号 ID 或中文标签（如 `miss` / `eat` / `hug` / `night` 或自定义暗号名称） |
| `urgency` | 否（默认 `auto`） | `auto`（23:30–07:30 自动静默）、`quiet`（始终静默）、`normal`（正常响铃）、`urgent`（30 秒持续响铃，5 分钟冷却） |
| `isSpoiler` | 否（默认 `false`） | 设为 `true` 开启隐私盲盒，对方锁屏不预览正文，需点进网页刮开查看 |

---

## 附录：M5.4 建表 SQL（仅首次需在 Supabase SQL Editor 执行一次）

```sql
create table if not exists public.shortcut_tokens (
  partner_id text primary key check (partner_id in ('beijing', 'lyg')),
  token_hash text not null,
  token_prefix text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

alter table public.shortcut_tokens enable row level security;
revoke all on public.shortcut_tokens from anon, authenticated;
grant all on public.shortcut_tokens to service_role;
```
