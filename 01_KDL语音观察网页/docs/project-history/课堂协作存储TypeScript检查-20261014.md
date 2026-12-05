# 课堂协作存储TypeScript检查

日期：2026-10-14。项目级后端维护，承接[TypeScript首批](采集协作后端TypeScript首批-20261014.md)，不推进前端M028迭代或代替用户验收。

## 授权及当前前端

用户原话：

> 那继续把核心数据库存储代码逐步纳入TypeScript检查，先从课堂协作这块开始，保留现有运行入口和数据，注意与正在迁移的前端兼容，Fastify先不引入。

登记为项目级`decision_collection_classroom_store_typescript_20261014`。开始时MCP为revision1059、M028 iteration38 IMPLEMENTING：前端继续迁移本地设置、观察回顾和处理进度，原录音/存储/同步/卡牌保持。旧状态页中的iteration37不是当前阶段，实际以MCP为准。本批读取Vue API、数据验证和classroom Pinia状态约定，未改前端页面、公共协议字段、依赖或运行入口。

实施前16个明确源码/文档文件保存为`snapshot_06512a60a22a47ffb8a6f4ca2aac3f66`，SELECTED_FILES_ONLY，经核验可恢复所选字节；不含真实数据库、名单、原音、密钥、安装依赖或完整Git。原课堂Store的SHA-256为`94177679fa46734b0a22211cb0cb9d59244dae5fd847914320a581cf292daadb`，兼容测试对其校验后使用，不用现源码伪装旧版本。

## 实现范围

- [m028-online-store.mjs](../../app/backend/m028-online-store.mjs)加入严格checkJs：角色、名单、课堂/参与状态、分配历史、交接、采集租约、幂等回执、审计与事务返回值都有明确类型。请求保留unknown，以键、取值和业务守卫逐步细化，没有整段假定外部JSON已经合法。
- [online-store.ts](../../app/backend/types/online-store.ts)声明内部持久化状态、成员目录、固定SQLite行、事务结果及Store返回接口；浏览器公共DTO继续在原collection-contracts.ts。SQL、表结构(id/revision/data)、schema及v1协议、16项命令业务顺序保持；没有类型输出或运行时TS导入。
- 类型细化需要将若干既有条件封装成有类型的守卫，以及捕获已验证局部字段、复用已取得的成员。presence仍写入相同上报字段，仍不增加全局revision。权限、回执签名、录音占用、暂停/收尾与交接归属规则保持。
- 阶段指标目录只加JSDoc阶段ID约束，不改目录内容。独立tsconfig及check脚本纳入课堂Store、目录和新增类型/契约文件；当前严格覆盖七个JS模块，其他Store及供应商仍在后续范围。
- [实现类型契约](../../app/backend/types/online-store.type-test.ts)从真实.mjs函数返回类型检查到传输接口、公共DTO和VueDTO，检查返回值及输入边界未变成any，增加五项错误schema/生命周期/回执/事务值/阶段负例；沿用首批公共类型兼容及七项负例。

数据库读取仍只检查现有schema标签，固定SQLite行和存储JSON用两处局部类型声明描述原写入格式，明确这是既有信任边界，不能宣称已验证全部历史数据结构或自动修复损坏数据。未知/缺失状态的现有null、undefined及fallback规则保留。

## 运行与数据兼容验证

新增[两个原源码对照测试](../../app/tests/online-store-type-migration.test.mjs)：旧源码创建虚构私课、邀请、分工、观察阶段、活跃录音及待接交接，关闭数据库后复制到全新临时目录；当前Store打开后核对SQLite表结构、revision、原始JSON、公开响应和旧回执完全相同，原闭库副本不被改写。新旧代码再分别继续结束录音和接受交接，核对分配历史、租约及保存状态一致；只对各自新生成的审计随机ID作比较归一化，原ID不变。旧录音回执不能复活已完成或已交接采集。

[汇总检查报告](../../app/evidence/online-store-types-2026-10-14T15-12-28-544Z/report.json)通过：后端strict/checkJs/noEmit检查七个JS与六个TS文件，两项旧数据库兼容检查2/0/0，已有HTTPS/临时SQLite/恢复/同步/Pinia回归112/0/0，当前Vue严格类型和Vite构建通过。两组运行检查共114项，原始TAP、错误输出、编译覆盖及输入SHA-256随报告保存；运行期间选定输入与最终回归依赖均无变化。Vite仍有已有大体积代码块提示，不作为本批已优化体积的证据。

汇总入口为[verify-online-store-types.mjs](../../app/scripts/verify-online-store-types.mjs)，要求隔离测试证书及实施前源码基线，专项检查不得跳过；缺省基线时单独测试会说明skip，不能认定通过。原始运行回归证据位于[112项报告](../../app/evidence/collection-backend-first3-2026-10-14T15-12-29-759Z/report.json)。实际HTTPS检查与单元模拟分别理解，虚构原音字节只证明字节/区间运输，不证明解码或麦克风。

所有数据库由测试源码生成，未访问或转换真实数据库、未重启真实凭据服务、未调用云ASR/模型或重置用量，没有Fastify、生产入口切换或用户验收。共享资料和访谈Store尚未全部纳入严格类型检查，独立Python分析服务不在本轮范围。
