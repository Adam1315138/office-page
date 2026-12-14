# 更新日志

版本号与 Office 加载项 manifest 中的 `<Version>` 保持一致：例如 v1.3.0 对应 `1.3.0.0`。

## v1.3.0 — 2026-12-15

### 新增

- 联网搜索新增 **DeepSeek 搜索（官方，复用模型 Key）**，调用 DeepSeek 官方 Search API（`/v1/tools/search`）
- 搜索请求带 `need_content: true`，返回结果会附带网页正文
- 新增 DeepSeek Fetch API（`/v1/tools/fetch`）支持：问题里粘贴的 `http(s)` 链接最多抓取 3 个
- 浏览器端本地服务不可用时直连 DeepSeek Search / Fetch API
- 新增 `tests/deepseek.test.mjs`，覆盖请求参数、结果映射、错误信息、服务端接口与直连降级（全部使用 mock，不消耗额度）

### 改进

- 模型 Base URL 为 `api.deepseek.com` 时，DeepSeek 搜索直接复用模型 API Key，不需要另填搜索 Key
- 新安装默认选择 DeepSeek 官方搜索源；旧的免费源和商业搜索源仍保留，可随时切换
- 搜索/抓取失败时会给出针对 DeepSeek 配置的提示
- README 补充 DeepSeek 官方接口的配置、计费和限制说明

### 部署

- 本地项目迁移到 `D:\Tools\office-page`，共享加载项目录迁移到 `D:\Tools\office-addins`
- 开机自启脚本同步更新项目路径和可用的 Node 路径
- 三个 Office 加载项 manifest 版本升级到 `1.3.0.0`

### 计费说明

DeepSeek Search / Fetch API 按成功请求计费（5 元/1000 次，以 DeepSeek 官方文档为准）；失败或无结果不计费，模型 token 费用另算。

更早版本请查看 Git 提交历史。
