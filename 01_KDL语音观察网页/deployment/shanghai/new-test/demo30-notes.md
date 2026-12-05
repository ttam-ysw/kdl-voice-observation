# TGMD独立30人演示资料

仅通过现有API新建独立名单“TGMD演示班（30人）”和协作测评“演示TGMD测评 · 30人”。30个全新学生ID、虚构姓名，性别未知、生日留空；只将原管理员列为组织者，不预发邀请。五位老师账号、课堂观察、原10人名单和全部旧测评/评分不修改。

本机严格检查与编译：

```powershell
node './01_KDL语音观察网页/app/node_modules/typescript/bin/tsc' -p './01_KDL语音观察网页/deployment/shanghai/new-test/tsconfig.demo30.json' --pretty false
node './01_KDL语音观察网页/deployment/shanghai/new-test/build-demo30.mjs'
```

运行 `node create-tgmd-demo30.mjs --config=/etc/kdl-preview/demo30.private.json`，私有配置：

```json
{
  "schema": "kdl.tgmd.demo30.config.v1",
  "origin": "https://preview.kdl-observe.cn",
  "expectedAdminId": "shanghai-preview-admin",
  "credentialsPath": "/etc/kdl-preview/accounts.private.json",
  "journalPath": "/var/lib/kdl-preview/demo-private/expand-30.private.json"
}
```

配置/账号文件/journal为0600，journal父目录0700；使用独立的 `expand-30.private.json`，不扩写先前改名工具journal。账号文件兼容原 `accounts.admin.username/password` 和本机 `passwords.admin` 格式。命令行、输出及新工具journal不包含密码。线上固定preview域并使用系统CA；仅本机loopback验证可指定 `localTest:true,caPath:<测试根证书>`，仍严格校验证书。

第一次发送前，先持久化固定名单、测评、30学生ID、两条原请求与操作号/载荷签名。只有 `/api/tgmd/commands` 的 `saveRoster` 和 `/api/tgmd/collaboration/commands` 的 `createAssessment` 两个业务写入。重复运行使用同一journal，已确认动作跳过；中断后仅核对原请求，仍为unknown时停止，不自动重发或另造ID。不得删除/另换journal绕过保护；同名名单已存在且没有原journal时拒绝创建。

本机实际验证入口 `verify-demo30-local.mjs --server=<隔离服务信息JSON>`，已在 `https://127.0.0.1:52638` 完成30项检查：严格CA、仅两条TGMD写入、第二次执行0条新写入、30个新学生ID、旧测评快照/评分与课堂/账号保持、只一名组织者、无邀请。结果 `demo30-local-verification.json`；不代表公网、实体手机或用户验收。工具自身不使用SSH、不操作数据库、不调用真实供应商。
