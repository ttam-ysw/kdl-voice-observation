# 独立 preview 演示资料更新

本工具只通过认证后的 HTTPS 现有 API 工作，不导入数据库、不执行 SQL、不使用 SSH。正式域名固定为 `https://preview.kdl-observe.cn`，并核对原独立测试初始化文件中的管理员、三账号ID及种子课堂。原 `start-preview.mts/.mjs` 和四组件冻结包不改。

从项目根本机检查、编译：

```powershell
node './01_KDL语音观察网页/app/node_modules/typescript/bin/tsc' -p './01_KDL语音观察网页/deployment/shanghai/new-test/tsconfig.demo-update.json' --pretty false
node './01_KDL语音观察网页/deployment/shanghai/new-test/build-demo-update.mjs'
node './01_KDL语音观察网页/deployment/shanghai/new-test/verify-demo-update-local.mjs' --bundle='<完整冻结组合包绝对路径>'
node './01_KDL语音观察网页/deployment/shanghai/new-test/verify-demo-update-local.mjs' --existing-import --bundle='<完整冻结组合包绝对路径>'
```

更新前由维护方停 preview、备份其完整私有状态，再恢复同一独立服务。确认新版页面已接入后，使用私有配置调用（不要把账号密码放进命令行）：

```text
node update-demo-directory.mjs --config=/etc/kdl-preview/demo-update.private.json
```

私有配置精确结构：

```json
{
  "schema": "kdl.preview-demo-update.config.v1",
  "origin": "https://preview.kdl-observe.cn",
  "expectedAdminId": "shanghai-preview-admin",
  "bootstrapPath": "/var/lib/kdl-preview/data/initialization.private.json",
  "credentialsPath": "/etc/kdl-preview/accounts.private.json",
  "journalPath": "/var/lib/kdl-preview/demo-private/update.private.json"
}
```

输入初始化文件使用原 `kdl.shanghai-preview.initialization.v1`；账号文件使用原安装器生成的 `kdl.shanghai-preview.accounts.v1`，`accounts` 包含 `admin/android/iphone` 的 `username/password`。三个原账号均先登录核对ID和角色，密码从不重置。配置、初始化文件、账号文件和journal须为0600，journal父目录0700，不能是符号链接；journal仅允许系统临时目录或 `/var/lib/kdl-preview`，不能写进仓库。安装器的 `/var/lib/kdl-preview` 本身为0751，以保留ACME读取，因此请另建 `demo-private` 0700目录，不要为更新脚本修改原父目录权限。

实施内容：

- 三个原账号仅使用 `setRole` 将显示姓名改为杨尚吴（管理员）、李宏俊、包于；ID、用户名、密码与已有会话保留。
- 使用 `createTeacher` 新建普通观察员曾灵博 `preview-zenglingbo`、周陈 `preview-zhouchen`。随机密码只存私有journal的 `newAccounts`，不打印。
- 仅原初始化指定的10人名册使用 `saveRoster` 保留原学生ID/号码，姓名按号码依次改为林沐辰、陈若溪、周知远、王书禾、赵星澄、徐嘉言、沈可昕、何明轩、顾思齐、苏予安。原演示课堂内容与任何用户新建名单不改。
- 新建“演示观察课堂”，三个原账号加入，李宏俊/包于各负责5名学生；另外两位老师暂不加入，便于现场测试邀请。
- 从更新后的名册合法导入一份 TGMD 名单并创建“演示TGMD测评”。若管理员已导入同一原种子名单，则首次journal前只读核对它的sourceRosterId、学校班级、原10个学生ID/号码及旧测试姓名（或已采用的虚构名），绑定后合法编辑该名单的姓名，保留名单ID、学生ID、性别生日等字段；原始sourceRosterVersion不变，仅增加名单本身version。仅杨尚吴是新测评组织者，不预先发送邀请，不写分数；原TGMD测评姓名/老师快照与评分保持。

名册必须仍具有原10个种子学生ID、号码和原测试姓名（或本工具已更新的虚构姓名）。已存在的TGMD来源名单会在首次journal写入前预查；发现名字、学生、来源或学校班级不符，或者多个候选，会在修改业务前停止。后续再运行还核对先前绑定的ID及性别生日等字段签名，不覆盖用户变更。原已创建课堂/测评保存的是姓名快照，不能用现有API原位改名，因此新建演示课堂并保留旧课堂。

每个写请求在发送前保存原 `operationId`、完整载荷及签名；重启首先核对原回执。核对仍为 unknown/not_found 时停止，不自动重发、不另起操作号。重复完成执行不增加老师、课堂、测评或名单版本。若收到明确失败，也保留原请求供维护方检查。

最小运行与恢复步骤：

1. 使用上述原配置、原初始化文件、当前有效的三个原账号密码及同一个私有journal。只有首次更新需要维护方停独立preview并备份，调用API时preview必须已恢复运行；不停止原有三个网站。
2. 执行一次命令。`PREVIEW_DEMO_DIRECTORY_UPDATED` 表示本次工具流程完成；记录报告里的新课堂与测评ID。新建老师均为普通观察员，其密码仅从私有journal的 `newAccounts.zenglingbo`、`newAccounts.zhouchen` 交付，不能复制整个journal到公开报告或Git。原三个密码不变。
3. 如进程中断或成功回执丢失，保留原journal和配置，重新执行同一条命令。工具会先核对已经发送的原请求，确认成功后继续；不会从头创建第二套资料。
4. 如报告 `DEMO_OLD_REQUEST_STILL_UNKNOWN`，保留现场并停止本轮更新。核对仍缺少回执不代表原请求失败，不得清空journal、编辑 `dispatched/operationId/signature` 或换journal绕过保护。维护方结合原操作号、回执和当前实体核验后另行修复；`DEMO_COMMAND_REJECTED` 也保留原请求，不自动换号。
5. 来源名单被用户修改、目标绑定不匹配等前置检查失败时，保留用户资料，不改回测试姓名来强行通过。数据库备份恢复属于独立维护流程，本工具不会自动回滚、删除或覆盖数据库。

本机验证使用临时虚构 HTTPS、已冻结 Nuxt/Nitro/业务核心；包含丢成功回执后原号恢复、unknown不重发、重复执行、原密码与会话保持、旧课堂/旧测评/用户自建名单保持及原学生ID保持。不会连接真实供应商或上海服务器。不要将本机验证当作线上或实体手机验收。

本轮最终版本：TypeScript 6.0.3 独立严格检查通过；源SHA256 `e5009b0794ded5abb41a65e50c5699909854a727ec6af23c16914fedd87a1337`，运行SHA256 `f3d36fc04482dee880b2ce2d529b313979d21f8754d54ae3f9ce276f553637ad`。测试入口为 `verify-demo-update-local.mjs`；无既有来源名单路线39项，`--existing-import` 既有来源名单路线49项，分别保存在 `demo-update-local-verification.json` 和 `demo-update-existing-source-verification.json`，不累计为88项独立检查。后一组额外核对已有名单ID、性别生日等字段、原始导入版本、已有个人与协作评分快照，以及用户编辑来源名单后在创建journal和修改业务前拒绝。
