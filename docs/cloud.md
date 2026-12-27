# 晨风塔罗的个人同步服务

未配置后端时页面照常使用本机数据，设置中显示未连接。云同步只适用于 Pages，连接电脑的局域网版本继续使用本机 SQLite。

## 首次部署

1. 使用独立的 Supabase 项目。按 [GitHub 登录的配置说明](https://supabase.com/docs/guides/auth/social-sign-in/auth-github) 创建 OAuth App，Homepage URL 使用此 Pages 站点的完整根地址（含项目目录和末尾斜杠），授权回调使用该项目 Auth 设置显示的地址。将 Client ID 与 Client Secret 仅填在 Supabase 的 GitHub 登录设置中。只开启 GitHub 登录，关闭其他登录方式和匿名登录。Site URL 和允许跳转地址均设为完整的 Pages 根地址，无通配符。
2. 用数据库管理员在独立项目中依次执行 [初始迁移](../supabase/migrations/20261226000100_morning_wind.sql)、[早晚回顾与个人牌意迁移](../supabase/migrations/20261226000200_review_insights.sql)、[牌阵问卜人迁移](../supabase/migrations/20261226000300_spread_querent.sql)、[牌阵补牌迁移](../supabase/migrations/20261227091437_spread_clarifiers.sql) 和 [牌阵发牌迁移](../supabase/migrations/20261227093151_spread_concealed.sql)。已有项目只需按顺序执行尚未应用的迁移，再发布新页面。保留 `mw_private` 私有，不要加入暴露的 API schema。访问以绑定的 GitHub 数字 ID 为准，仓库内设为此站点的主人。其他部署者需要先更换该 ID 和测试数据。匿名及其他用户必须无法调用读取、写入、版本查询。不要在共享数据库中复用凭据。
3. 在 GitHub 仓库 Actions Variables 中设置 `MW_SUPABASE_URL` 与 `MW_PUBLISHABLE_KEY`，分别为项目 HTTPS 根地址和 [sb_publishable_ 开头的公开客户端密钥](https://supabase.com/docs/guides/getting-started/api-keys)。手动运行 Publish Morning Wind。构建只接受这两项公开值。管理密钥、数据库密码、OAuth secret 及个人记录均不得写入工作流、前端或仓库。使用 GitHub Pages 同源托管的其他项目应同样可信，路径本身不隔离同源浏览器存储。
4. 发布后先以临时浏览器配置验证 GitHub 登录、同账号两端增删改、离线编辑、版本恢复，以及未授权账号拒绝访问。已有日记的每台设备应先导出备份，使用原浏览器和原网址开启合并。未看到同步成功时间前，保留所有设备的浏览器数据。

## 旧版本兼容

新版使用 `mw_pull_v2`、`mw_put_v2` 和原有的 `mw_history`。升级仅调整函数权限和格式校验，沿用版本表。旧页面仍可同步原有格式，已带回顾信息的日记需要刷新到新版才能修改。浏览器数据库从 v3 升至 v4 时只增加个人牌意存储。v5 沿用原有数据和存储结构，避免旧标签页覆盖问卜人姓名。云端保留旧客户端未传的姓名，新版可发送空字符串明确清空。旧页面若提示无法保存，请保留原标签页和草稿，重新载入并核对后保存。

## 本地验证

- 用 Playwright 和 Chromium 运行 `node tests/check-spreads.cjs`、`node tests/check-sync.cjs`、`node tests/check-offline.cjs`、`node tests/check-review.cjs`、`node tests/check-backup.cjs` 和 `node tests/check-recap.cjs`。可设置 `CHROME_BIN` 指定浏览器。测试使用临时资料、模拟账号和受控请求。
- 安装测试依赖 `@electric-sql/pglite@0.6.4` 后运行 `node tests/check-cloud-db.cjs`。它在内存中执行数据库迁移，覆盖账户绑定、权限、版本、删除和恢复。
- 发布构建使用 `node tools/pages-cloud.cjs` 将公开配置写入产物。源文件的默认配置为空。
- 浏览器登录库是 `@supabase/auth-js@2.121.0` 的 AuthClient，使用 `esbuild@0.28.2` 按 ESM 格式打包，许可见 [auth-license.txt](../web/auth-license.txt)。只在有有效配置时加载。
