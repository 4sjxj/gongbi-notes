# 共笔 · 和好友互看的笔记应用

一个 iOS 备忘录风格的网页应用：注册登录后写自己的笔记，添加好友后可以互相阅读笔记并留言。
前端是纯静态页面（无需构建），后端用 Supabase（Auth + Postgres + 行级安全 RLS），部署在 Netlify。

## 功能

- 邮箱注册 / 登录，用户名唯一，好友靠用户名搜索
- 我的笔记：新建、编辑、删除，自动记录更新时间，列表显示字数与时间
- 好友：按用户名发申请、接受 / 拒绝、移除好友（对方已申请时可直接互加）
- 好友动态：只显示已接受好友的笔记；点开可阅读全文并留言
- 权限：笔记仅本人与已接受好友可读，好友不能改你的笔记；陌生人看不到内容（由 Postgres RLS 强制，不靠前端隐藏）

## 目录

```
site/           前端静态站（发布目录）
  index.html
  styles.css
  app.js
  config.js     需填 Supabase URL 与 anon key
supabase/
  schema.sql    建表 + 权限策略，在 Supabase SQL Editor 整段执行
netlify.toml    发布目录配置
```

## 部署步骤

### 1. Supabase

1. 新建项目，等待初始化完成。
2. 打开 SQL Editor，把 `supabase/schema.sql` 全部粘贴执行一次。
3. Authentication → Providers → Email 保持开启；测试阶段可在 Authentication → Sign In / Providers 里关闭
   “Confirm email”，这样注册后能立刻登录。若保留邮箱验证，注册后需先点邮件里的确认链接。
4. Project Settings → API 复制 `Project URL` 与 `anon public` key，填进 `site/config.js`：

```js
window.APP_CONFIG = {
  SUPABASE_URL: 'https://xxxx.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOi...'
};
```

> `anon` key 是给浏览器用的公开密钥，可以放前端；`service_role` key 拥有全部权限，绝不能放进前端或仓库。

### 2. GitHub

```bash
git init
git add .
git commit -m "共笔：好友共享笔记"
git branch -M main
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
```

### 3. Netlify

- 方式一（推荐）：Netlify → Add new site → Import an existing project → 选 GitHub 仓库，
  Build command 留空，Publish directory 填 `site`，Deploy。
- 方式二：把 `site` 文件夹直接拖进 Netlify 的 Deploys 页面（Drag and drop）。

部署后得到 `https://<站点名>.netlify.app`，若 Supabase 开启了邮箱验证，记得在
Authentication → URL Configuration 里把该域名加入 Redirect URLs。

## 本地预览

```bash
cd site
python3 -m http.server 8080
```

浏览器打开 http://localhost:8080。注意直接双击 `index.html` 也能打开，但部分浏览器对本地文件的跨域请求更严格，用上面的方式更稳。

## 数据表

| 表 | 作用 | 关键字段 |
| --- | --- | --- |
| `profiles` | 用户资料 | `id`（同 auth.users）、`username` 唯一 |
| `notes` | 笔记 | `owner`、`title`、`content`、`updated_at` |
| `friendships` | 好友关系 | `requester`、`addressee`、`status`（pending / accepted） |
| `comments` | 留言 | `note_id`、`author`、`content` |

权限要点：`notes` 的 SELECT 允许“本人或已接受好友”，INSERT/UPDATE/DELETE 仅限本人；
`comments` 的 SELECT/INSERT 要求调用者能读到该笔记，避免陌生人绕过好友关系留言。
