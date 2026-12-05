# M006 数据协议验证

仅验证格式与确定性关系，不是网页或导出功能实现。所有样例均为虚构，不读取真实课堂文件，不上传数据。

- `fixtures/`：M003 五类观察和七种本地状态样例。
- `examples/`：可直接查看的虚构 TXT、账本 JSON、音频索引。
- `schema.test.mjs`：标准 Schema 正反例。
- `invariants.test.mjs`：编号、顺序、历史、结束、导出与保留规则。
- `export-contract.test.mjs`：内存双包内容、哈希、追溯和快照字节模型。

复现：Node.js 20+；首次运行 `npm ci --ignore-scripts --no-audit --no-fund` 安装锁定依赖，然后 `npm test`。安装依赖需要网络，测试本身离线。`node_modules` 与本地缓存不进入版本管理。

“通过”不代表真实音频可播放、数据库事务/刷新恢复成功、浏览器下载成功或 Android/iPhone 测试通过。验收范围见 `../../docs/M006-验证报告.md`。
