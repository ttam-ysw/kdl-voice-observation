# 数据结构

M006 已将 M003 草案正式化为三个 Draft 2020-12 Schema：

- `observation-local.schema.json`：本地逻辑快照。
- `ledger-snapshot.schema.json`：对外已结束账本固定快照。
- `audio-index.schema.json`：原音包索引及第一份文件的哈希。

技术补齐见 [Schema说明](M006-schema-notes.md)，中文课堂说明与文件合同见 [M006协议](../docs/M006-记录格式与导出协议.md)。Schema不能单独证明引用正确、历史未改写或原音可播放；应结合 `../tests/m006` 验证。当前待用户验收，不代表网页功能完成。
