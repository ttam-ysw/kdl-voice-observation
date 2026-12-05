# 采集协作后端TypeScript首批

日期：2026-10-14。项目级后端维护，承接[前三项改进](采集协作后端前三项改进-20261014.md)；前端M028迁移独立推进。

## 授权原话与范围

> 那继续做第4项，逐步给采集协作后端引入TypeScript，保留现有运行入口，注意和正在迁移的前端保持兼容，Fastify先不引入。

用户提供另一开发对话关于共享接口文档的讨论后追加：

> 根据这个对话再看一下这个 接口文档需不需要再完善一下。

这两项实际指令保存为项目级`decision_collection_backend_typescript_20261014`，未将引用中的助手建议当作新的用户原话。此前“前三项只用现有技术”的范围保留为该批历史；本批授权新增后端开发类型检查，不推翻前端技术决定。

## 实施与兼容

开始及交付检查时，前端为M028 iteration38：迁移本地课堂设置、观察回顾和处理进度，保留原录音、存储、同步和卡牌。本批没有修改这些页面或重置其目标进展。实施前12个明确文件保存到`snapshot_64cf1676fede4764b7f0974108dcc271`，经核验为SELECTED_FILES_RECOVERABLE；覆盖为所选源码与文档，不含完整Git、安装依赖、密钥和真实数据。

- 使用现有固定TypeScript 6.0.3，新增开发依赖`@types/node`24.19.0及其锁定依赖，保留Vue/Pinia/Vite/vue-tsc版本。独立`tsconfig.backend.json`启用strict、allowJs、checkJs、noEmit及NodeNext，不生成或替换运行文件。
- JSDoc关联三个既有API：m028-online-api.mjs、m028-shared-api.mjs、m028-interview-api.mjs；连带严格检查config/asr.mjs及asr-hotwords.mjs。Node继续直接加载原`.mjs`入口，公共TS和后端类型只通过类型导入被引用。
- 公共[collection-contracts.ts](../../app/contracts/collection-contracts.ts)声明16种课堂命令、13种访谈动作、课堂和短观察响应。访谈响应是当前消费投影，未完整建模的供应商、派生和恢复字段仍为unknown。后端Buffer及Store接口留在backend/types/collection-api.ts，浏览器不导入Node或SQLite实现。
- 外部JSON输入仍是unknown，由既有运行校验处理；路由和Range结果使用判别联合。新增的防御分支及对象/数值判定保留既有已定义请求行为，没有变更协议、保存算法、幂等和权限规则。
- 类型检查发现后端真实返回reportedState:null而Vue声明遗漏null。只补正frontend-pilot/src/contracts.ts这一处接口类型声明，使完整课堂兼容检查通过；没有用错误抑制绕过该差异。该共享接口声明本批由后端对话修改，页面和状态代码仍归前端对话。
- 新增`npm run check:backend-types`，核对检查配置、版本锁、实际五个JS检查范围与必需类型文件，拒绝关闭检查、忽略诊断和JS静态运行导入TS，并比对编译文本/磁盘哈希。四项后端DTO对当前VueDTO检查与七项非法请求/状态/未知值负例一并编译。
- 完善[共享入口](../../app/docs/collection-backend-contract-v1.md)，新增[字段详表](../../app/docs/collection-backend-payloads-v1.md)，补齐具体请求/响应、各域版本、认证、未知状态、幂等例外及两个对话的共享文件修改权。继续保留冷备恢复与证据边界。

采用已有JS严格检查而保留运行入口的方式符合TypeScript的[checkJs](https://www.typescriptlang.org/tsconfig/checkJs.html)和[noEmit](https://www.typescriptlang.org/tsconfig/noEmit.html)选项。类型只提供开发检查，不校验收到的JSON或代替数据库事务。

## 验证与边界

证据与源码哈希见[汇总报告](../../app/evidence/collection-backend-types-2026-10-14T14-46-09-608Z/report.json)，其中后端严格类型检查通过，四项VueDTO兼容及七项非法类型负例有效，Vue严格类型与Vite构建通过；现有112项HTTPS/临时SQLite/恢复/同步及Pinia回归全部通过、0失败、0跳过。该次运行中选定源码哈希未变，原有依赖版本变化为零。单元模拟与实际HTTPS检查分别理解，Vite仍提示已有大体积代码块，不等于构建失败或本批已优化其体积。

随后前端对话更新LocalReview.vue及local-panels.ts，旧构建结果仅适用于旧哈希。交付前已重新完成[最新前端兼容检查](../../app/evidence/collection-backend-types-refresh-2026-10-14T14-48-52-343Z/report.json)：严格后端类型、Vue类型与Vite构建再次通过，检查期间选定输入没有变化；112项运行回归所选依赖仍与受测哈希一致，因此复用其原始证据。前端继续开发时应按新源码再次检查，不把这个时间点的通过登记为其整个M028迭代交付。

受影响API和ASR配置另有[38项针对性回归](../../app/evidence/collection-backend-types-config-2026-10-14T14-42-56-840Z/report.json)，全部通过；与112项存在重复，不相加作独立检查总数。配置测试中的解码器路径只作文件存在性夹具，不执行实际声音解码。

首次汇总遗漏隔离证书环境变量，原[失败记录](../../app/evidence/collection-backend-types-2026-10-14T14-45-15-992Z/report.json)保留；补齐KDL_M023_CERT_CONFIG后重跑运行检查。此前已通过的类型与Vue检查在源码哈希复核不变后复用，复制原始输出，不将失败运行写成通过。测试中既有沙箱原子保存权限限制以获授权的隔离执行复验，没有削弱原子保存或路径保护。

SQLite Store、完整HTTPS入口、恢复工具、供应商实现及独立Python分析服务尚未全量类型化；它们当前保留原运行和校验。新增公共声明仍需随运行实现维护，类型通过不证明未检查模块一定符合接口。

没有Fastify、数据库替换、真实数据转换、生产入口切换、真实服务重启、外部ASR/模型调用、额度重置或用户验收。下一批可沿当前检查入口逐个纳入Store，先梳理unknown输入及事务内已验证数据，再扩大严格覆盖；不是本次已完成事实。
