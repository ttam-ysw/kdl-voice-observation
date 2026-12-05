# M014 iPhone 格式兼容修复与复测

日期：2026-09-09，M014第1轮。本页保留MIME兼容修复的阶段证据。用户已重启加载修复并遇到下一处AUDIO_INVALID，已有2条发送登记，下面的零发送恢复命令不再适用。当前入口和操作以 [音频解码离线排查](M014-iPhone音频解码离线排查.md) 为准。

## 观察与定位

用户在iPhone Safari反馈：“识别请求：UNSUPPORTED_MEDIA”。随后只读核对手机批次：已于2026-09-08T19:55:38.283Z启动，有效至20:55:38.280Z，最多3次；`dispatch`为空。没有重新提交手机音频，也没有读取用户原文、原音、API Key或其他进程环境。该错误尚未形成音频发送登记，不能把它计成供应商成功或由此估算实际账单。

后端原规则只接受逐字匹配的MIME名称，例如 `audio/webm;codecs=opus`。WebKit官方实现会在分号后生成空格，形成 `audio/webm; codecs=opus` 或 `audio/mp4; codecs=mp4a.40.2`；旧规则会在创建识别任务时拒绝这些合法形式。[WebKit实现](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/platform/mediarecorder/MediaRecorderPrivateEncoder.cpp)。带双引号的codec参数也属于标准语法。[RFC 6381](https://www.rfc-editor.org/rfc/rfc6381.html#section-3.1)。

本机已用旧白名单和WebKit同款空格声明复现同样的报错，且保持零上传。这能确认代码存在兼容缺口；尚未直接读取这台iPhone保存的具体MIME字符串，因此具体手机触发形式仍属推断，修复后的真机结果待用户反馈。

## 修复边界

- 后端解析既有音频类型的合法空格、制表符、参数名大小写及双引号写法；仍仅允许WebM/Opus、Ogg/Opus和MP4/AAC等原白名单组合。未知codec、多个codec、视频、额外参数、重复参数、控制字符及超长声明仍拒绝。
- 原始声明保留在原元数据与解码证据中，不改录音、哈希、时长或首次原文。实际容器、codec、音轨数、采样率、字节数、哈希与完整解码校验仍执行；没有把格式检查整体关闭。
- 产品前端55项资源未重建或变动。无需修改手机存储、旧M006合同、已接受Demo或M012构建；本次不修改共创工具，不执行Git提交推送。

## 原批次的受限恢复

格式修复需要重启后端。新增明确的 `--resume-unused-after-format-fix` 入口，仅能恢复**发送登记完全为空、尚未到期、原启动标记完整**的手机批次，而且最多一次。只追加 `resumed-unused.json`，不删除或改写原授权、启动标记或发送登记，不延长原有效期，不补充调用次数。只要存在任何一次发送登记，或批次已过期、被恢复过，都会拒绝恢复。

启动先取得原4194端口，再激活授权；旧服务未停止或端口被占用时不会消耗恢复标记。每次音频发送仍先独占写入原有编号的登记文件；即使旧对象与恢复对象并存也不能超过3个文件。恢复后只允许原授权时间窗口内的课堂连接，早于手机批次的历史课堂仍不能获得新上传权限。

重新连接不自动提交旧录音或未知任务。用户通过既有“重新录音”操作明确创建新尝试，旧音频、旧格式与失败历史保留。新片段在保存、回读核验后才可占用原3次额度之一，预算仍为本批0.10元、累计20元以内。

## 用户操作

1. 在原PowerShell窗口按Ctrl+C停止旧4194服务，保持该窗口的配置。
2. 运行：

```powershell
node scripts/start-m014-iphone.mjs --resume-unused-after-format-fix
```

3. 看到 `M014_IPHONE_READY` 后，把新输出的完整HTTPS链接直接复制到iPhone Safari打开，包含 `#pair=…`。新链接会替换旧连接凭证，仍是4194，因此手机原记录可恢复。
4. 在原课堂准备麦克风，对报错条目点“重新录音”，按住再说同一句，松手等待识别。确认成功后再完成原约定的其余虚构测试句，总共最多3次发送。旧录音不删除。
5. 等文字入账后播放原音，刷新、关页重开，再核对文字与对应原音。实际真机结果回报后才更新通过状态。

不要重用首次启动命令创建新批次，也不要删除私有标记。若出现 `AUTHORIZATION_HAS_DISPATCHES`、`AUTHORIZATION_INVALID` 或 `EEXIST`，保留现状并回报该代码；它们表示已有登记、授权无效/到期或一次恢复已使用。

## 验证结果

| 层次 | 结果 | 证据与限制 |
|---|---|---|
| M014及关联M010/M011/M012/M013、安全、手机HTTPS回归 | 164项通过、0失败 | `app/evidence/m014-iphone-media/regression.log`；包含5项MIME正反例/真实解码/HTTP检查和5项未使用批次恢复检查；无真实云端调用 |
| 真实HTTPS浏览器复现与恢复 | 9项通过、0页面异常 | `browser-results.json`；桌面Chrome触摸、真实MediaRecorder/IndexedDB/FFmpeg。测试专用getter模拟WebKit的空格格式，上游为进程内替身 |
| 原音与界面 | 哈希、元数据保全及目视检查通过 | 重录保留第一次字节和完整尝试，第二次音频关联新原文；`repaired-rerecord-playing.png`的原播放条保留 |
| 刷新与完整浏览器重开 | 原文及两次原音恢复，无新增上传 | 浏览器测试仅产生1次本地上游替身调用，与真实手机批次分离 |
| Windows Playwright WebKit | 无法提供MediaRecorder实测 | 已安装的Windows测试引擎没有MediaRecorder，`webkit-format.json`明确记录限制，未当成Safari通过 |
| iPhone Safari真实识别 | 修复后待用户亲测 | 原反馈为UNSUPPORTED_MEDIA；不把上述桌面自动化登记成真机成功 |

浏览器验证初次误选了折叠历史中的隐藏播放按钮而超时；修正测试定位为可见播放条后9项通过，未为通过测试改动产品UI。源文件指纹、原批次零发送核对与前端资源保全见 `app/evidence/m014-iphone-media/verification.json`。
