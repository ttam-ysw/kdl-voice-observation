# 本轮检查与发布准备

本目录所有脚本指向新独立演示 `feature-trim-refined-20261030-b2f6`。a7c9 已保留为历史发布；其脚本、包、manifest 与汇总证据已复制到 `evidence/releases/a7c9/`，原日志和截图保持。本轮 b2f6 单独构建、检查和发布，不能沿用 a7c9 的通过结果。

## 执行顺序

1. 主代理完成严格前端检查、新演示 typecheck 与 generate，并保留退出状态和日志。
2. `node serve-demo.mjs` 仅监听 `127.0.0.1:4320`，服务新版 `.output/public`。
3. `node check-browser.mjs` 检查课堂/访谈，`node check-tgmd.mjs` 检查完整 TGMD；两者默认本机新地址。可用环境变量 `ONLY` 定向排查，最终必须清除 `ONLY` 运行完整旅程。
4. 查看 `evidence/screen-index-classroom.json` 与 `evidence/screen-index-tgmd.json` 的实际截图，核对留白和页面层级。脚本没有把无溢出当成美观验收。
5. `python check-source-preserved.py verify` 对照本轮已采集的 804 个正式文件，检查新增、删除及字节变动。不要重新覆盖 before 基线。定稿源码用 `python freeze-source.py --record frozen-source-b2f6-final.json` 单独冻结；构建和最终检查后用同命令加 `--verify` 复核，旧 `frozen-source.json` 和 `frozen-source-final.json` 仅代表 a7c9 阶段的构建。
6. 定稿后 `python build-publication.py` 仅封装新版静态目录。`deploy-prepared.ps1 -Publish` 上传精确两文件后增加独立 Nginx 路由；无 `-Publish` 时也会上传文件，但不会发布。
7. 公开版用 `DEMO_URL` 指定新 HTTPS 地址后重新运行两个完整旅程，再执行 `node check-keyboard.mjs`、`python check-public.py` 与源文件复核。键盘脚本使用当前 `publication-build.json` 的公开地址。
8. `python finalize-evidence.py` 只接受精确公开 URL、精确包哈希且非局部运行的本轮通过结果；检查各报告汇总数与实际条目一致、静态检查和服务器回执同属该包、最终源码及正式基线仍一致。它核验实际课堂 ZIP、TGMD 个人/班级 PDF、Excel 和分页图片 ZIP，合并截图索引并生成 `PUBLICATION.md` 与图集。`verification-history.json` 保留旧运行及日志的索引和哈希；旧失败结果不加入最终通过数。

## 服务器前提和重试边界

- 新静态目录 `/var/www/kdl-design/feature-trim-refined-20261030-b2f6` 必须不存在。
- 新发布器 `/root/feature-trim-refined-publish-b2f6-20261030.py` 与同名压缩包不覆盖不同字节的已有文件；归档、发布器均与本轮准备记录核对 SHA-256。
- 服务器配置必须为 `/etc/nginx/conf.d/zz-kdl-preview-tls.conf`，指定 server_name 且有唯一的根 location 插入位置；应用服务必须 active。
- 发布器只新增静态 location 并校验/reload Nginx；核对原应用服务状态、应用配置、其他 Nginx 文件和既有路由保持。
- 失败或结果未知不自动重发。先核对原操作；脚本失败时只回退自己写入的 Nginx 字节，静态目录和私有备份留下供诊断。成功发布后的新修改应使用新不可变版本，不覆盖已交付地址。

以上是发布准备与检查方法，不能代表真实后台、实体手机或用户验收。
