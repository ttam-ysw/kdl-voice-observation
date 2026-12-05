# M013 启动、禁用与验证

## 当前可用结果

后端代码及离线测试已提供。首轮3次获准真实识别均成功，三句虚构脚本逐字匹配。原始尾索引M4A已修复；额外M4A/WebM/Ogg各1次真实请求也成功且原文逐字一致。两轮6次授权已用完，当前具备M013送验条件。无需重建或修改4183/4187录音网页，后端不会读取已有浏览器录音。

工作目录为 `D:\codexproject\KDL_Intelligent_Observation_Clean\01_KDL语音观察网页\app`。Node要求22以上；本机核查为24.19.0。

不配置任何凭据时运行：

```powershell
npm run server:asr -- --port 4174
```

健康检查为 `http://127.0.0.1:4174/health`，此时 enabled=false、ready=false、ASR_DISABLED。Ctrl+C停止该后端；已结束的浏览器录音不受影响。`npm run server`保留M008原健康检查模式。

## 真实调用前必须具体落实的内容

先核对已接受M013目标中账号、境内地域、测试样本及费用授权。仅有密钥不代表允许上传课堂数据或产生费用。首轮3次授权已用完，证据见 `../../tests/m013/real-call-plan.json`。已完成的额外批次见 `../../tests/m013/format-call-plan.json`：固定三个文件哈希，合计17.4655秒，3次调用成功，授权上限3次/20秒/0.01元，不重试、不自动更换格式。不要删除执行标记重新发送；新批次须另行落实具体授权。

待用户确认后使用其阿里云百炼北京地域账号与业务空间，核对选中模型可用、计价规则及授权预算。API Key在本机受控终端或后端秘密存储中输入，不放聊天、网页、URL、Git、截图或命令行参数。不要使用通义对话模型替代专用ASR。

## 配置说明

程序不自动读取 .env。只从启动进程的指定环境变量加载配置；CLI随后从自身环境删除密钥与本地调用令牌变量，保留后端闭包内所需值。解码子进程使用独立白名单环境。

| 变量 | 要求 |
|---|---|
| KDL_ASR_ENABLE | 仅值1启用，其他值均关闭 |
| KDL_ASR_API_KEY | 北京地域账号的专用Key，仅后端使用 |
| KDL_ASR_CLIENT_TOKEN | 独立随机本机调用令牌，至少32字符，不能等于API Key |
| KDL_ASR_REGION | 固定cn-beijing |
| KDL_ASR_WORKSPACE_ID | 获准的北京业务空间ID；留空使用官方北京旧域名 |
| KDL_ASR_FFMPEG / KDL_ASR_FFPROBE | 本机可信可执行文件的绝对路径 |
| KDL_ASR_AUDIO_MODE | direct默认直传；wav仅由服务端显式选择派生副本 |

已验证的本机解码运行时路径、版本及哈希见验证报告。它们位于既有应用安装目录，不随项目打包。此轮验证了可运行和所选格式，未证明这些解码二进制没有漏洞；上线前需复核版本与隔离策略。

可在本机交互式PowerShell中采用以下方式输入Key；这段代码不应由助手在缺少授权时代填执行：

```powershell
$taskSecret = Read-Host '请输入获准的北京地域 API Key（不显示）' -AsSecureString
$taskSecretPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($taskSecret)
try {
  $env:KDL_ASR_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($taskSecretPointer)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($taskSecretPointer)
  $taskSecret.Dispose()
}
$taskRandomBytes = New-Object byte[] 32
$taskRandom = [Security.Cryptography.RandomNumberGenerator]::Create()
try { $taskRandom.GetBytes($taskRandomBytes) } finally { $taskRandom.Dispose() }
$env:KDL_ASR_CLIENT_TOKEN = [BitConverter]::ToString($taskRandomBytes).Replace('-', '')
[Array]::Clear($taskRandomBytes, 0, $taskRandomBytes.Length)
```

随后在同一受控终端设置已核对的地域、业务空间和两个解码程序路径。确认授权后才设置KDL_ASR_ENABLE=1并启动。不要打印令牌或完整环境。真实调用停止后，清除该终端中两个敏感变量，停止后端，再以未启用状态启动。切换环境变量不会更改已运行进程，必须重启使禁用生效。

## 调用与诊断

按 [合同](m013-asr-contract.md) 执行登记→上传→查询。本地调用程序的Authorization只用独立令牌。第一次请求健康状态并记录instanceId；工作建立后保存ticket与原代数，在5分钟内及时取得结果。每次上传均先测量文件哈希、字节数、格式和时长。

接口不接受本机文件路径或远程URL，因此文件读取属于已获准的调用方工作。原音留在调用方；后端仅内存处理。健康ready=true只表示配置准备好，认证失效要根据真实错误与账号控制台排查。

取消或超时后，outcome=unknown表示可能已送达上游，也可能发生费用；不得换ticket盲重试。保留请求标识和非敏感状态，在获准范围内核对服务端记录。不要为了排查而输出完整上游响应、音频Base64、转写正文或请求头。

## 复现离线验证

先将两个解码程序路径放入KDL_ASR_FFMPEG及KDL_ASR_FFPROBE。测试自动使用明显的虚构令牌，并将上游连接替换成独立本机HTTP服务；不需要真实Key。

```powershell
node --test tests/m013/*.test.mjs tests/backend.test.mjs tests/m010/*.test.mjs tests/m012-*.test.mjs
node --test ../tests/m006/*.test.mjs
```

测试在内存中生成固定音调作为文件有效性样本；音调不能证明中文识别正确。本轮不运行会重新生成前端构建的全量npm test，而是逐项核对M012已接受构建的全部资源哈希。测试自己关闭临时HTTP服务、取消解码子进程；不使用实体麦克风或浏览器数据。

报告及TAP输出位于 `../../docs/M013-后端实现与验证.md` 与 `../evidence/m013-r1/`。真实ASR验证须另记，不得用这里的模拟上游请求ID冒充服务商请求ID。
