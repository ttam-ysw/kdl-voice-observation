# 上海独立测试版本更新

2026-10-22的TGMD可选缺项原因另经[限定版本兼容审查](../../../docs/界面与TGMD线上测试版更新-20261022.md)，使用 `update-preview-tgmd-20261022.py` 仅接受已固定的旧、新完整清单；复用本工具的备份与恢复生命周期。普通命令的下述同核心／契约限制保持，不用该一次性入口更新其他版本。

本工具只更新 `preview.kdl-observe.cn`，不用于原课堂观察、体测登记或论文登记站点。只支持公共契约、业务核心和独立启动器均不变的前端兼容更新；若这些指纹变化，应另行审查迁移与回退，不绕过本工具的拒绝。

本机先构建并冻结新的完整组合包，再用 `pack-preview.py` 打包。服务器只上传已核对归档和本脚本，不安装依赖、不现场构建。归档、manifest 的 SHA256 作为独立参数，不能从未核对的归档里自行取得后充当外部依据。

```text
python3 update-preview-release.py \
  --archive /tmp/kdl-preview-<manifest前12位>.tar.gz \
  --sha256 <完整归档SHA256> \
  --manifest-sha256 <application-release.json完整SHA256>
```

仅限 root 在固定上海主机执行。归档只接受 `/tmp` 或 `/root` 的 `kdl-preview-*.tar.gz` / `.tar`，只允许 `bundle/`、`launcher/` 中的普通文件和目录；拒绝符号链接、硬链接、特殊文件、重复和越界路径。文件数量由经过外部SHA核对的新manifest决定，不固定为最初1234份。

执行顺序：

1. 核对当前运行包、私有配置、停写前状态、资源限制与零供应商配置。把新包解到全新release目录，核对全部文件、相同核心/契约、相同launcher，检查脚本语法。
2. 只读检查课堂全部active采集租约，以及访谈`recording`状态。发现占用返回退出码2及课堂/设备/操作ID摘要，不以时间过期为由清理租约。此时不停止运行服务。
3. 把原配置、unit、部署记录、账号初始化文件及证书备份到服务器root私有的新目录。原样保留秘密，不将其输出到终端或Git。
4. 停止且只停止`kdl-preview.service`，要求正常退出。取得原实例文件锁，再检查一次活跃采集。若停前后出现迟到租约，保留租约并立即恢复原服务，中止换包。
5. 静默持锁期间，复制完整原data目录（含成员JSON、初始化与请求日志、可能的WAL/SHM等），核对副本哈希。同时以SQLite backup接口为五库各生成一份新目录备份，运行quick_check并比较所有表的逻辑摘要。备份停留服务器`/root/kdl-preview-updates/<UTC时间>/`，权限0700。
6. 只替换config的`apiRoot`、`frontendStage`，以及unit的`WorkingDirectory`和launcher路径。其他unit字节、原账号密码、data目录、seed、证书、域名、端口和Nginx保持。
7. 释放实例锁，启动preview。用严格校验自签叶证书、正确SNI和Host的HTTPS请求检查`/healthz`及`/app/`，再核对零供应商状态、kernel cgroup限制、五库逻辑摘要、成员与初始化文件、账号文件以及原三个站点的PID和配置哈希。

失败时恢复原config/unit与原部署记录，以**原data目录**重新启动旧版本。不会把旧备份覆盖回data，避免抹去新进程短时运行期间用户提交的评分。备份、失败候选包和更新日志全部保留；补偿也失败时明确记录`RECOVERY_REQUIRES_OPERATOR`，不宣称已恢复。

五库为`online-classrooms.sqlite`、`shared-materials.sqlite`、`online-interviews.sqlite`、`online-evidence.sqlite`、`classroom-guidance.sqlite`。TGMD成绩、协作和账号凭据在原课堂库中，一并保留；数据库摘要只保存哈希及行数，不输出名单、文字或原音。

更新会短暂关闭独立测试入口，已打开的旧页面可能需要在保存完成后刷新以加载新前端资源；不强制刷新、不清除浏览器离线资料。服务器一致备份覆盖此次preview服务的受控五库及文件，不代表所有手机已同步，也不扩大为整台服务器或原三个站点的一致备份证明。

资源限制下的冷启动可能超过10秒。启动和补偿恢复均以monotonic时钟等待最多90秒；每轮systemd查询、严格TLS/Host探针和睡眠均受剩余时间约束。只有正确PID的运行状态、HTTPS页面及零收费校验全部通过才算健康，不用“进程已启动”代替。持续连接失败会保留`PREVIEW_HEALTH_TIMEOUT:ConnectionRefusedError`等原因；补偿失败同时记录经格式限制的真实RuntimeError代码，不把任意异常内容、密码、请求或证书细节输出。

本机隔离检查：

```text
python test-update-preview-release.py
```

检查使用临时虚构数据和真实SQLite WAL，不调用网络/systemd或真实供应商；成功更新与补偿路径的系统服务边界由模拟适配验证。服务器实际启动、HTTPS、资源限制及浏览器流程须另外验证，不用本机结果替代。
