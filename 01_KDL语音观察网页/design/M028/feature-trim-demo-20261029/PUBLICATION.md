# 功能精简演示：独立静态发布说明

已于 2026-10-29 发布独立演示。发布后 48 项公网与服务器只读核对全部通过：13 个静态文件逐字节 SHA-256 及响应头一致，GET/HEAD 正常，缺失路径和发布工具为 404，POST 被拒绝；原 `/app/` 和访谈演示均返回 200，原应用 PID、启动时间、重启次数、配置哈希与发布回执一致，原 Nginx 路由保持。结果见 [公网核验记录](evidence/public-assets-verification.json) 与 [服务器发布回执](evidence/publication-server-20261029T152512957Z.json)。这些检查不替代实体手机测试和用户验收。

固定访问路径：`https://preview.kdl-observe.cn/design/feature-trim-demo-20261029-a7f2c9/`。

演示源码位于 `01_KDL语音观察网页/app/frontend-pilot/demos/feature-trim-20261029/`，构建使用该演示自己的 Nuxt `.output/public`。打包器明确拒绝其他目录，防止混入正式应用构建。根级允许固定静态文件；其余资源需在 `_nuxt/`、`assets/` 或 `media/` 中，不发布源码、map、配置、密钥或验证脚本。

## 打包

在仓库根运行：

```powershell
python '01_KDL语音观察网页/design/M028/feature-trim-demo-20261029/build-publication.py'
```

如显式指定路径：

```powershell
python '01_KDL语音观察网页/design/M028/feature-trim-demo-20261029/build-publication.py' --public-dir 'D:/codexproject/KDL_Intelligent_Observation_Clean/01_KDL语音观察网页/app/frontend-pilot/demos/feature-trim-20261029/.output/public'
```

工具生成固定 slug 的 `.tar.gz` 与本机 `publication-build.json`，后者同时记录已审阅发布器的 SHA-256。发布器发生变化后必须重新打包，使执行字节与记录一致。包内 `publication-manifest.json` 精确列出所有静态文件的大小与 SHA-256。Nuxt 内联初始化脚本按实际 HTML 提取 CSP 哈希，不放开脚本 `unsafe-inline`。连接限定在本 Demo 路径，麦克风、摄像头、定位、Worker 和页面嵌入关闭。

## 上传与发布

`deploy-prepared.ps1` 默认仅上传两份精确文件并核对服务器 SHA-256；只有显式传 `-Publish` 才调用一次服务器发布器。主任务已完成本轮发布，以下命令保留作为操作记录。

```powershell
# 只上传并验证，不发布
& '01_KDL语音观察网页/design/M028/feature-trim-demo-20261029/deploy-prepared.ps1'

# 本轮主任务完成本机验证后执行的发布方式
& '01_KDL语音观察网页/design/M028/feature-trim-demo-20261029/deploy-prepared.ps1' -Publish
```

工具读取本机 `publication-build.json` 并核对包和发布器哈希。相同远端文件可只读核对后复用；发现同路径不同文件或软链则拒绝覆盖。上传回执和服务器发布结果按唯一时间戳写入本目录 `evidence/`，不覆盖旧证据。远端结果未知时只记录异常，不自动重复发布。

只上传刚刚核验过的包和 `publish-demo.py` 两个文件到服务器 `/root/`。沿用 `deployment/shanghai/connect.ps1` 中现有 SSH 身份和固定 known_hosts 校验；不要创建新凭据，不要将私钥内容写入命令、报告或发布包。SCP 保持 `BatchMode=yes`、`IdentitiesOnly=yes`、`StrictHostKeyChecking=yes`，明确使用该连接器登记的私钥路径和 known_hosts 文件。

上传后的远端命令结构：

```text
python3 /root/feature-trim-demo-publish-20261029.py --archive /root/feature-trim-demo-20261029-a7f2c9.tar.gz --sha256 <publication-build.json中的archiveSha256>
```

通过现有连接器执行该单条命令，并将 JSON 结果保存为本轮发布证据。网络执行经自动审核后沿用固定主机密钥和身份；发布后的公网及服务复核均为只读，没有再次发布或重启服务。

发布器只创建 `/var/www/kdl-design/feature-trim-demo-20261029-a7f2c9/`，在 `/etc/nginx/conf.d/zz-kdl-preview-tls.conf` 增加该静态路径。已有路径或目标目录存在即拒绝，不覆盖任何原演示。先保存原配置，再原子写入、检查 Nginx 语法并平滑重载。原应用 PID、启动时间、重启次数、应用配置哈希、其他 Nginx 配置及原有路由必须保持。发生失败时恢复原配置；若发现配置被第三方改变，拒绝覆盖并报告。已写入的静态文件与私有备份保留，供核对原因。

## 发布后核验

1. 公网入口和全部精确清单资源返回成功，内容 SHA-256 与本机匹配。
2. 实际执行演示交互，检查脚本错误、CSP 错误、外部请求、麦克风与持久存储访问。
3. 复核旧 `/app/`、图片入口和原访谈 Demo 均仍可访问，服务状态与发布结果一致。
4. `build-publication.py` 和 `publish-demo.py` 不在公网白名单；直接访问应返回 404。
5. 浏览器模拟尺寸与公网检查不等于实体手机或用户验收。

本轮工具纯函数已检查允许/拒绝文件名、内联脚本哈希和打包/服务器 CSP 一致性。最终包为 133,627 字节、13 个文件，SHA-256 为 `eca86473213198e4e022532425eb129102bb9ab7e721273d125802dcb8f58e4a`；本机包、发布回执及公网字节一致。浏览器交互结果另由主任务记录，不将这里的 HTTP 核验冒充界面或实体设备验收。

## 发布前风险复核

- 2026-10-29 实时只读检查确认：当前全局与 TLS 虚拟主机没有将 404 转入应用的 `error_page`。新路径使用独立 `^~` 静态 alias，index 跳转仍在该前缀内，缺失文件由静态处理直接返回 404。无需引入 SPA 回落，也不加可能拼错 alias 路径的 `try_files`。
- 实际 Nuxt HTML 包含 importmap、初始化和 JSON 脚本，均由发布工具按实际字节提取哈希。外部模块及 chunk 由 `script-src 'self'` 加载；动态样式、图片与音频 Blob 已有对应策略。
- 当前演示使用 `fflate.zipSync` 和现有手写 PDF 生成，均无需 Worker。构建会附带现有 TGMD 导入模块的 `inflate-worker` chunk；仅出现这个文件不代表运行了 Worker。最终实际浏览器检查须确认没有 Worker 实例或 CSP 违例，不将未实际触发的旧导入功能视为本演示能力。
- 发布工具新增 PowerShell 脚本已通过语法解析，并由主任务完成上传和发布；服务器回执与后续公网核验已分别保存在 `evidence/`。此前导航修复前的包与失败证据继续保留，没有覆盖为成功记录。
