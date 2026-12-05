export const changes=[
 {id:'J01',title:'退出按课堂状态显示',kind:'条件隐藏',where:'观察页',detail:'开放课堂只显示“暂时退出”。管理员关课后，个人仍可采集并“确认完成”；本人完成后进入只读。',impact:'减少误点完成；关闭课堂与个人完成仍分开。',ids:'0141 / 0142 / 0150',area:'classroom',view:'observe'},
 {id:'J02',title:'原版入口统一放回工作台',kind:'去除重复入口',where:'管理页',detail:'管理页移除重复“打开原版”；工作台和加载失败时的兼容入口继续保留。',impact:'管理员少一个重复按钮，兼容退路仍可找到。',ids:'0018 / 0108 / 0114',area:'classroom',view:'manage'},
 {id:'J03',title:'访谈导出集中到资料页',kind:'合并入口',where:'访谈复核',detail:'深层复核页不再重复导出，统一回“资料与导出”选择内容。',impact:'少一处导出操作；复核到导出多一步，文字和原音能力保持。',ids:'0284 / 0285 / 0291 / 0319 / 0320',area:'interview',view:'workspace'},
 {id:'J04',title:'文字与发言人一起整理',kind:'合并弹窗',where:'访谈时间线',detail:'点击一句话，直接修改文字和发言人；外点收回并保留草稿。首文、修订历史及原号核对另有入口。',impact:'减少弹窗切换；默认仅改这一句，不变更团队声纹。',ids:'0277 / 0279 / 0281 / 0297 / 0298 / 0314 / 0324 / 0325 / 0332',area:'interview',view:'workspace'},
 {id:'J05',title:'按学生状态去重“报告”',kind:'条件隐藏',where:'TGMD名单',detail:'主按钮已经是报告时，更多菜单不再重复显示报告；本人评分或待分配时仍可从更多查看报告。',impact:'仅减少重复入口，领取、交接和评分权限保持。',ids:'0623 / 0624 / 0633',area:'tgmd',view:'workspace'},
 {id:'J06',title:'复核页只保留顶部返回',kind:'去除重复入口',where:'观察记录复核',detail:'顶部返回固定可见，移除底部重复返回。保存未决仍先核对。',impact:'底部更清楚；长内容无需滚到末尾才能返回。',ids:'0193 / 0198',area:'classroom',view:'review'},
 {id:'J07',title:'课堂资料统一导出入口',kind:'合并入口',where:'课堂管理',detail:'一个导出按钮，再选文字或文字加原音；资料不全时仍可导出已有内容并标明范围。',impact:'多一步选择内容，减少平行按钮；不等于完整系统备份。',ids:'0432 / 0433',area:'classroom',view:'manage'},
 {id:'J08',title:'PDF优先，其他格式收起',kind:'收进更多',where:'TGMD报告',detail:'PDF作为主要操作；多页图片ZIP、当前页PNG、设备分享放到“图片与分享”。',impact:'高频操作突出；其他格式多一步，功能继续可用。',ids:'0551 / 0552 / 0553 / 0554',area:'tgmd',view:'workspace'},
];
