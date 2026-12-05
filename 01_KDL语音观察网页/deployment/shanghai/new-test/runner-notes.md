# 上海独立测试启动器

独立测试入口，不替换原三个网站。默认不读取供应商环境或启用收费；2026-10-24按用户明确授权启用独立讯飞访谈，额度和验证见[联合发布记录](../../../docs/名单管理资料同步与访谈测试版联合更新-20261024.md)。源码 `start-preview.mts` 在本机严格检查、编译，服务器运行 `start-preview.mjs` 和已核对的冻结组合包，不需要 `node_modules` 或Nuxt开发服务器。部署核验脚本使用服务器Python，运行服务仍为Node。

本机编译（从项目根运行）：

```powershell
node './01_KDL语音观察网页/app/node_modules/typescript/bin/tsc' -p './01_KDL语音观察网页/deployment/shanghai/new-test/tsconfig.json' --pretty false
node './01_KDL语音观察网页/deployment/shanghai/new-test/build-preview.mjs'
node './01_KDL语音观察网页/deployment/shanghai/new-test/verify-preview-local.mjs' --bundle='<完整冻结组合包绝对路径>'
```

服务启动：`node --max-old-space-size=256 /opt/kdl-preview/releases/<release>/launcher/start-preview.mjs --config=/etc/kdl-preview/config.json`。

配置精确结构（路径填写实际冻结版本）：

```json
{
  "schema": "kdl.shanghai-preview.config.v1",
  "apiRoot": "/opt/kdl-preview/releases/<release>/bundle/components/api/releases/<api-release>",
  "frontendStage": "/opt/kdl-preview/releases/<release>/bundle/components/frontend/releases/<frontend-stage>/public",
  "stateDirectory": "/var/lib/kdl-preview/data",
  "certificatePath": "/etc/kdl-preview/tls/server.crt",
  "keyPath": "/etc/kdl-preview/tls/server.key",
  "seedPath": "/etc/kdl-preview/seed.private.json",
  "origin": "https://preview.kdl-observe.cn",
  "port": 8445
}
```

`config.json` 与 `seed.private.json` 均须由专用服务用户拥有、0600；数据目录 0700，首次必须为空。证书及父路径不能为符号链接。私钥支持服务用户独占的 0600，或 root 拥有、当前服务主组可读的 0640；证书须包含独立域名 SAN、CA:FALSE、匹配私钥且未过期。8445 仅监听 loopback。反向代理必须使用 HTTPS 上游、保留准确 Host 并去掉 forwarded/x-forwarded-*，继续保留应用 Origin、CSRF 等校验。

私有 seed JSON 结构为 `{"schema":"kdl.shanghai-preview.seed.v1","passwords":{"admin":"<随机密码>","android":"<不同随机密码>","iphone":"<第三随机密码>"}}`。密码均 12–128 字符、不能相同，不可写进 Git、报告或日志。三个用户名固定为 `preview-admin`、`preview-android`、`preview-iphone`，后两者为普通观察员。首次生成独立测试管理员、10名虚构学生的班级和公开课堂，两位老师各分配5人；TGMD 可在工作台自行创建测评，沿用同一批测试账号。

初始化先持久化原操作号，意外中断后按相同操作恢复。完成后保存 `initialization.private.json`，正常重启不再读取 seed、不重置密码、不重建班级、不覆盖后续数据。修改配置中的域名会被状态目录原绑定拒绝，不能直接复用原目录到其他域名。

课堂短观察ASR仍使用显式空配置、过期且零余额授权及抛错guard；访谈派生分析、证据、提醒Store仍为`enqueue-only`，不启动收费worker。独立讯飞实时转写／声纹由私有`iflytekConfigPath`显式接入，不复用旧站环境或密钥；省略该字段保持完全禁用。实际配置路径限定为`/etc/kdl-preview/iflytek.private.json`，服务用户0600；凭据不放在数据或静态目录。累计额度写入原访谈库，重启不清零；到期阻止新云请求，重启后仍能访问原资料。分析仍由loopback stub返回禁用。`runtime-status.private.json`每15秒更新脱敏状态，不包含密码、凭据或会话。

启用前在最终冻结包运行`verify-preview-local.mjs --bundle='<绝对路径>' --iflytek-fixture`验证假凭据、零云调用、重启用量保留与到期行为。当前讯飞启动器SHA为`9514ebe31e0b6d655609d834bc0041ab185962eb9da71ff50bf8981f1db1af3b`，放在`/opt/kdl-preview/launchers/`的不可变版本目录；实际位置读取部署记录，不假定仍在旧release的launcher目录。父目录与代码目录须0755，启动前使用服务用户执行`node --check`；云配置和密钥仍0600。

普通`update-preview-release.py`仅适用原禁用云服务的配置，不可直接用于当前已启用版本。已执行的精确过渡为`activate-preview-iflytek-20261024.py`及`update-preview-speech-timeout-20261024.py`，均固定已审阅版本、先核对无采集／未决执行，再停服务、备份、更新并逐表核验；不清零用量，失败只回退代码配置。未来更新必须基于当前release与授权另行核对，不能移除字段套用旧升级器。

存活使用 `/healthz`；已有 `/readyz` 表达的是 ASR 可用性，因此本轮预计为503。技术验证还须核对密码登录、课堂/TGMD实际接口、同账号身份、重启恢复、禁用供应商和旧站保持，不能只以首页200作为完成。实体安卓/iPhone、麦克风与用户验收仍需单独执行。
