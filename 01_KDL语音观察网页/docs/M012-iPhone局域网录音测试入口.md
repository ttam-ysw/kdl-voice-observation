# M012｜iPhone 局域网录音测试入口

- 日期：2026-09-08。
- 用户要求：直接在手机测试，开放局域网网站；用户明确设备为 iPhone，浏览器为 Safari。
- 结果：已启动局域网证书引导页及 HTTPS 真实录音入口。电脑侧连接、证书、资源和页面检查通过；尚未收到本轮 iPhone 访问、录音或回放结果。
- 工作流：revision 342，M012 iteration 2，IMPLEMENTING，REAL_RECORDING 仍为 PARTIAL。仅准备既有功能的手机亲测入口，不修改共创插件、目标或验收状态。

## 当前入口

| 用途 | 地址 | 状态 |
|---|---|---|
| iPhone 首次设置 | http://192.168.1.24:4188/ | 已启动，提供步骤及公开证书 |
| iPhone 真实录音 | https://192.168.1.24:4187/ | 已启动，根路径为 local-recording.html |
| 原电脑真实录音 | http://127.0.0.1:4183/ | 继续运行，原构建未变 |
| 已接受的电脑 UI Demo | http://127.0.0.1:4185/ | 原快照保持不变 |

电脑当前使用以太网，地址为 `192.168.1.24/24`，网关 `192.168.1.1`。iPhone 应连接同一路由器提供的 Wi-Fi。旧地址 `172.31.216.141` 当前已不属于网卡，不能继续作为手机入口。没有启用公网转发或云端隧道。

HTTPS 与引导页由同一个隐藏 Node 进程提供，启动时 PID 为 `62048`。实际启动时间、PID 和入口记录在 `../app/evidence/m012-iphone-lan/runtime.stdout.log`；运行错误记录在同目录 `runtime.stderr.log`。现有 Node TCP 入站规则已允许当前 Public 网络，本轮未修改防火墙或网络类别。

## iPhone 操作

1. 用 Safari 打开引导页，点击“下载测试证书”，允许下载描述文件。
2. 在 iPhone 设置的“已下载描述文件”中安装 `KDL LAN Test 2026-09-08`。
3. 进入“设置 → 通用 → 关于本机 → 证书信任设置”，为该证书开启完全信任。安装描述文件与开启 SSL 信任是两个步骤，依据[苹果官方说明](https://support.apple.com/zh-cn/102390)。
4. 回到引导页，点击“进入真实录音页面”。新建虚构测试课堂，主动准备麦克风并允许访问，然后按住说话、松开保存、播放原音。
5. 录音成功后，在相同 Safari、相同地址刷新，再关闭网页重新打开，分别检查已保存片段及原音回放。

每一步按用户实际反馈记录，未收到的结果不推定通过。手机全面兼容、系统中断、软键盘、浏览器驱逐等仍由后续真机专项验证。

Safari 录音需要安全上下文，普通 HTTP 局域网地址不能替代 HTTPS，见 [MediaDevices.getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)。浏览器数据按来源隔离：此 HTTPS 地址的录音保存于该 iPhone 的 Safari，电脑课堂和 Realtek 设备偏好不会自动同步至手机；更换协议、IP 或端口后也不会自动显示旧来源的数据。

## 证书与访问边界

- 测试根证书 SHA-256：`1DD239A9A16928967DE3480B39F3D2D45CF90A1366E5E3CB97EF96FAE685F16A`。
- 根证书有效至北京时间 2026-09-15 21:59:46；服务器证书有效至 21:58:46，SAN 为当前 LAN IP。根密钥 RSA 3072，服务密钥 RSA 2048，签名 SHA-256。
- 描述文件只有一个公开根证书载荷，允许移除，不含应用、VPN、设备管理或私钥。测试后可在 iPhone“设置 → 通用 → VPN与设备管理”移除该描述文件。
- 根签发私钥只在生成进程内使用，未导出或安装，结束时释放。服务器私钥位于仓库外的独立临时目录，继承权限已关闭，仅执行账户及 SYSTEM 可访问；未加入 Git，也不由网站提供。
- `certificate-info.json` 仅保存公开元数据和私有配置路径。启动工具从该路径读取证书；不向日志打印私钥。
- 两个服务仅绑定当前 LAN IP，并检查请求来源属于同一子网和 Host 与端口匹配。仅接受无正文的 GET/HEAD，请求路径只能命中预先载入的允许资源；HTTP 入口不提供录音产品文件。
- HTTPS 页面允许同源麦克风和 blob 原音播放，继续禁止页面网络连接与写入。网站不接收或上传录音，音频仍由已有本机存储服务保存。
- 未安装 Windows 根证书、关闭 TLS 检查或变更用户浏览器全局设置。自动浏览器检查仅在独立临时 Chrome 中固定本次叶证书公钥；iPhone 必须实际安装并信任证书后亲测。

## 实现与验证

新增文件：

- `../app/scripts/prepare-iphone-lan-certificate.ps1`：生成短期证书和受限私钥目录。
- `../app/scripts/serve-iphone-lan.mjs`：HTTPS 录音与 HTTP 证书引导服务。
- `../app/diagnostics/iphone-setup.html`、`iphone-setup.css`：手机设置说明。
- `../app/scripts/verify-iphone-lan.mjs`：当前运行入口、资源、访问边界与桌面浏览器检查。

本轮未重建或修改产品前端。实际 HTTPS 提供的全部 **59** 项资源与既有 `dist-local` 一致，构建 SHA-256 为 `711b2857c4b2c969bf7967fe807dafb453202336bd13a1ad9aa3651a2907ca56`。已接受的 Mock 构建仍为 `4df80122c5b89723e9af54f4437ab6c8ecd7f50f00aa5051ea06338f888b50f4`。

`../app/evidence/m012-iphone-lan/verification.json` 记录 **22 项通过**，包括：使用明确根证书且不跳过 TLS 验证的证书链/IP 核对、59 项资源字节比对、同网段边界、只读方法及 Host 限制、私有路径不存在、HTTP 不提供录音文件、原电脑入口保持一致，以及独立 Chrome 的 320/390 宽页面渲染、安全上下文和录音 API 可用性。页面加载未自动请求麦克风，未捕获实体声音。

`profile-verification.json` 另行记录实际下载的 plist 只有一个根证书载荷、允许移除且 DER 指纹匹配。截图 `setup-320.png`、`setup-390.png`、`recording-320.png`、`recording-390.png` 已生成，390 设置页和 320 录音页已人工查看；二维码由本地 ReportLab 生成，图像为 `iphone-setup-qr.png`。

这些检查来自服务所在电脑，不能证明路由器允许手机互访，也不能证明 iPhone 已信任证书或真实采音、可听回放、刷新恢复。上述手机结果均待用户反馈。

## 恢复方式

构建、LAN IP 和证书有效期未变时，无需重建或重新签发证书。在 app 目录读取公开元数据中的配置路径，再隐藏启动服务：

```powershell
$iphoneCertificate = Get-Content -LiteralPath 'evidence/m012-iphone-lan/certificate-info.json' -Raw | ConvertFrom-Json
Start-Process -FilePath 'C:\Program Files\nodejs\node.exe' -ArgumentList @('scripts/serve-iphone-lan.mjs', ('--config=' + $iphoneCertificate.configPath)) -WorkingDirectory (Get-Location).Path -WindowStyle Hidden
```

先核对该实例是否仍在监听，避免重复启动。若 IP 改变或证书过期，应重新准备证书并重新交付手机信任步骤，不把旧链接继续标为可用。停止服务不会清除 Safari 已保存数据；本轮未执行任何浏览器数据清理、Git 暂存、提交或推送。
