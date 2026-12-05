// Pinned task content; runtime eligibility is implemented separately. No model calls.
/** @satisfies {{phases: {id: import('../contracts/collection-contracts.ts').PhaseId, name: string}[], [key: string]: unknown}} */
export const guidanceCatalog = {
  "version": "m028-guidance-1",
  "source": "docs/fusion-plan/阶段规则与任务库草案.json",
  "sourceSha256": "6a5f5c194ab0c96e1d1af4c67c0c83236a10948aca706c2cb915fe55d9d4dfc7",
  "phases": [
    {
      "id": "P0",
      "name": "课前/到场"
    },
    {
      "id": "P1",
      "name": "准备/讲解/热身"
    },
    {
      "id": "P2",
      "name": "技能/协作练习"
    },
    {
      "id": "P3",
      "name": "比赛进行"
    },
    {
      "id": "P4",
      "name": "赛中暂停/交流复盘"
    },
    {
      "id": "P5",
      "name": "赛后复盘/礼仪/整理"
    },
    {
      "id": "P6",
      "name": "课后跟进"
    }
  ],
  "indicators": [
    {
      "id": "U001",
      "name": "完成规定的体能练习量",
      "domain": "运动能力",
      "dimension": "体能状况",
      "promptPhases": [
        "P2"
      ],
      "taskIds": [
        "T04"
      ],
      "applicability": "lesson_has_prescribed_load",
      "opportunity": "prescribed_and_actual_amount_available",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "没有规定练习量时只记录事实，不提示达标比较。"
    },
    {
      "id": "U002",
      "name": "连续活动中的运动表现",
      "domain": "运动能力",
      "dimension": "体能状况",
      "promptPhases": [
        "P1",
        "P2",
        "P3"
      ],
      "taskIds": [
        "T04"
      ],
      "applicability": "always",
      "opportunity": "comparable_activity_before_after",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "至少比较连续活动中的表现，单次技术动作不替代体能证据。"
    },
    {
      "id": "U003",
      "name": "履行足球角色职责",
      "domain": "运动能力",
      "dimension": "运动认知与技战术应用",
      "promptPhases": [
        "P2",
        "P3"
      ],
      "taskIds": [
        "T05"
      ],
      "applicability": "lesson_has_football_roles",
      "opportunity": "assigned_role_performance_visible",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "记录已分配的角色职责；无分工则不催补。"
    },
    {
      "id": "U004",
      "name": "识别具体攻防问题",
      "domain": "运动能力",
      "dimension": "运动认知与技战术应用",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T12",
        "T21"
      ],
      "applicability": "lesson_has_attack_defence",
      "opportunity": "problem_identification_visible_or_expressed",
      "preferredEvidenceKinds": [
        "student_quote",
        "observer_paraphrase",
        "teacher_evaluation",
        "direct_observation"
      ],
      "reminderNote": "保留具体问题和情境，允许有来源的教师评价。"
    },
    {
      "id": "U005",
      "name": "提出对应的攻防调整",
      "domain": "运动能力",
      "dimension": "运动认知与技战术应用",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T12",
        "T21"
      ],
      "applicability": "lesson_has_attack_defence",
      "opportunity": "adjustment_proposal_visible_or_expressed",
      "preferredEvidenceKinds": [
        "student_quote",
        "observer_paraphrase",
        "teacher_evaluation",
        "direct_observation"
      ],
      "reminderNote": "区分提出调整和已经执行；采访问题不算回答。"
    },
    {
      "id": "U006",
      "name": "在具体情境中运用足球规则",
      "domain": "运动能力",
      "dimension": "运动认知与技战术应用",
      "promptPhases": [
        "P1",
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T11"
      ],
      "applicability": "lesson_has_football_rules",
      "opportunity": "rule_use_opportunity",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "一般规则运用可观察，不能等同于U033的判罚执行。"
    },
    {
      "id": "U007",
      "name": "持球进攻技术的运用",
      "domain": "运动能力",
      "dimension": "运动认知与技战术应用",
      "promptPhases": [
        "P2",
        "P3"
      ],
      "taskIds": [
        "T06"
      ],
      "applicability": "lesson_has_attack_defence",
      "opportunity": "attacking_action_visible",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "包括现行规则中的射门、进球、运球突破过人及传接球；不改变规则边界。"
    },
    {
      "id": "U008",
      "name": "防守技术的运用",
      "domain": "运动能力",
      "dimension": "运动认知与技战术应用",
      "promptPhases": [
        "P2",
        "P3"
      ],
      "taskIds": [
        "T07"
      ],
      "applicability": "lesson_has_attack_defence",
      "opportunity": "defending_action_visible",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "包括现行规则中的防守技术；头球、开球、解围按实际攻防情境归类，不靠词面强分。"
    },
    {
      "id": "U009",
      "name": "成功传球次数",
      "domain": "运动能力",
      "dimension": "运动认知与技战术应用",
      "promptPhases": [
        "P2",
        "P3"
      ],
      "taskIds": [
        "T06"
      ],
      "applicability": "lesson_has_passing",
      "opportunity": "successful_pass_observed",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "保留可数的成功事件；评价词不能凭空增加次数。"
    },
    {
      "id": "U010",
      "name": "成功抢断次数",
      "domain": "运动能力",
      "dimension": "运动认知与技战术应用",
      "promptPhases": [
        "P2",
        "P3"
      ],
      "taskIds": [
        "T07"
      ],
      "applicability": "lesson_has_ball_contest",
      "opportunity": "successful_tackle_observed",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "区分防守动作和明确成功抢断。"
    },
    {
      "id": "U011",
      "name": "比赛阅读能力",
      "domain": "运动能力",
      "dimension": "体育展示或比赛",
      "promptPhases": [
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T08",
        "T21"
      ],
      "applicability": "lesson_has_match",
      "opportunity": "match_choice_or_reading_expressed",
      "preferredEvidenceKinds": [
        "student_quote",
        "observer_paraphrase",
        "teacher_evaluation",
        "direct_observation"
      ],
      "reminderNote": "战术层面的局面理解、无球选择等；不重复恢复U012。"
    },
    {
      "id": "U013",
      "name": "参与配合次数",
      "domain": "运动能力",
      "dimension": "体育展示或比赛",
      "promptPhases": [
        "P2",
        "P3"
      ],
      "taskIds": [
        "T08"
      ],
      "applicability": "lesson_has_cooperation",
      "opportunity": "cooperation_event_observed",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "同一配合事件去重；一次配合可另有战术或沟通证据。"
    },
    {
      "id": "U014",
      "name": "完成赛前、赛后礼仪",
      "domain": "运动能力",
      "dimension": "体育展示或比赛",
      "promptPhases": [
        "P1",
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T10"
      ],
      "applicability": "always",
      "opportunity": "etiquette_or_instruction_context",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "按已确认规则包括听教师讲解、相关注意表现、感谢观众及赛前赛后礼仪。"
    },
    {
      "id": "U015",
      "name": "为队友加油",
      "domain": "运动能力",
      "dimension": "体育展示或比赛",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T09"
      ],
      "applicability": "lesson_has_team",
      "opportunity": "encouragement_opportunity",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "记录真实鼓励，不提示为了填表表演加油。"
    },
    {
      "id": "U017",
      "name": "按约定时间到场",
      "domain": "健康行为",
      "dimension": "体育锻炼意识与习惯",
      "promptPhases": [
        "P0"
      ],
      "taskIds": [
        "T01"
      ],
      "applicability": "arrival_requirement_known",
      "opportunity": "arrival_observed",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "错过到场只能说明未观察；后续说法另标来源。"
    },
    {
      "id": "U018",
      "name": "穿着符合课堂要求",
      "domain": "健康行为",
      "dimension": "体育锻炼意识与习惯",
      "promptPhases": [
        "P0",
        "P1"
      ],
      "taskIds": [
        "T01"
      ],
      "applicability": "clothing_requirement_known",
      "opportunity": "clothing_visible",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "保存本课具体要求，不泛化评判学生。"
    },
    {
      "id": "U019",
      "name": "参与规定热身",
      "domain": "健康行为",
      "dimension": "体育锻炼意识与习惯",
      "promptPhases": [
        "P1"
      ],
      "taskIds": [
        "T03"
      ],
      "applicability": "lesson_has_warmup",
      "opportunity": "warmup_in_progress",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "过去的热身不能由赛后访谈冒充现场目击。"
    },
    {
      "id": "U020",
      "name": "参与器材布置与收放",
      "domain": "健康行为",
      "dimension": "体育锻炼意识与习惯",
      "promptPhases": [
        "P0",
        "P1",
        "P5"
      ],
      "taskIds": [
        "T02"
      ],
      "applicability": "lesson_has_equipment_duties",
      "opportunity": "equipment_setup_or_return",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "布置和收放分别有机会，课堂中段不反复催促收器材。"
    },
    {
      "id": "U021",
      "name": "维护足球器材",
      "domain": "健康行为",
      "dimension": "体育锻炼意识与习惯",
      "promptPhases": [
        "P0",
        "P1",
        "P2",
        "P3",
        "P5"
      ],
      "taskIds": [
        "T02"
      ],
      "applicability": "lesson_uses_equipment",
      "opportunity": "equipment_care_visible",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "只记录实际使用、爱护或损坏情境。"
    },
    {
      "id": "U022",
      "name": "按要求完成体育家庭作业",
      "domain": "健康行为",
      "dimension": "体育锻炼意识与习惯",
      "promptPhases": [
        "P0",
        "P6"
      ],
      "taskIds": [
        "T20"
      ],
      "applicability": "homework_assigned",
      "opportunity": "homework_followup_available",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "未布置家庭作业时不适用；材料来源需记录。"
    },
    {
      "id": "U023",
      "name": "制定个人锻炼计划",
      "domain": "健康行为",
      "dimension": "体育锻炼意识与习惯",
      "promptPhases": [
        "P4",
        "P5",
        "P6"
      ],
      "taskIds": [
        "T19"
      ],
      "applicability": "personal_plan_task_available",
      "opportunity": "plan_expression_available",
      "preferredEvidenceKinds": [
        "student_quote",
        "observer_paraphrase",
        "teacher_evaluation",
        "direct_observation"
      ],
      "reminderNote": "明确个人、时间和行动；问题模板不代替计划证据。"
    },
    {
      "id": "U024",
      "name": "采取自我保护行动",
      "domain": "健康行为",
      "dimension": "健康知识掌握与运用",
      "promptPhases": [
        "P1",
        "P2",
        "P3",
        "P4"
      ],
      "taskIds": [
        "T03"
      ],
      "applicability": "always",
      "opportunity": "self_protection_opportunity",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "与活动风险和安全要求关联，不能诱导冒险展示。"
    },
    {
      "id": "U025",
      "name": "采取保护他人的行动",
      "domain": "健康行为",
      "dimension": "健康知识掌握与运用",
      "promptPhases": [
        "P1",
        "P2",
        "P3",
        "P4"
      ],
      "taskIds": [
        "T15"
      ],
      "applicability": "always",
      "opportunity": "protecting_others_opportunity",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "自然安全行为即可，不制造危险事件。"
    },
    {
      "id": "U026",
      "name": "参与轻微运动损伤的处理",
      "domain": "健康行为",
      "dimension": "健康知识掌握与运用",
      "promptPhases": [
        "P1",
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T16"
      ],
      "applicability": "always",
      "opportunity": "minor_injury_response_observed",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "仅真实出现且教师允许时记录；没有伤情则不催、不判负向。"
    },
    {
      "id": "U027",
      "name": "成败事件后的自我调整",
      "domain": "健康行为",
      "dimension": "情绪调控",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T14",
        "T21"
      ],
      "applicability": "always",
      "opportunity": "success_or_setback_event",
      "preferredEvidenceKinds": [
        "student_quote",
        "observer_paraphrase",
        "teacher_evaluation",
        "direct_observation"
      ],
      "reminderNote": "明确成败事件与后续调整；没有事件时不催促。"
    },
    {
      "id": "U028",
      "name": "围绕任务与队友沟通",
      "domain": "健康行为",
      "dimension": "环境适应",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T09",
        "T21"
      ],
      "applicability": "lesson_has_team",
      "opportunity": "task_communication_opportunity",
      "preferredEvidenceKinds": [
        "student_quote",
        "observer_paraphrase",
        "teacher_evaluation",
        "direct_observation"
      ],
      "reminderNote": "说明围绕哪个任务，避免把采访者的话记到学生名下。"
    },
    {
      "id": "U029",
      "name": "履行合作分工",
      "domain": "健康行为",
      "dimension": "环境适应",
      "promptPhases": [
        "P0",
        "P1",
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T05"
      ],
      "applicability": "cooperation_roles_assigned",
      "opportunity": "cooperation_duty_visible",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "区分一般合作分工和足球角色职责。"
    },
    {
      "id": "U030",
      "name": "条件变化后调整行动",
      "domain": "健康行为",
      "dimension": "环境适应",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T12"
      ],
      "applicability": "always",
      "opportunity": "conditions_changed",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "只有人数、场地、规则等条件变化才提示补充调整行动。"
    },
    {
      "id": "U031",
      "name": "比赛中坚持不懈",
      "domain": "体育品德",
      "dimension": "体育精神",
      "promptPhases": [
        "P3"
      ],
      "taskIds": [
        "T13"
      ],
      "applicability": "lesson_has_match",
      "opportunity": "persistence_or_interruption_visible",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "围绕坚持、中断、无法坚持及原因；伤病与合理休息按安全边界处理。"
    },
    {
      "id": "U033",
      "name": "执行裁判判罚",
      "domain": "体育品德",
      "dimension": "体育道德",
      "promptPhases": [
        "P3"
      ],
      "taskIds": [
        "T11"
      ],
      "applicability": "lesson_has_referee",
      "opportunity": "referee_decision_observed",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "必须存在判罚机会，未判罚不算遗漏。"
    },
    {
      "id": "U034",
      "name": "按约定方式表达异议",
      "domain": "体育品德",
      "dimension": "体育道德",
      "promptPhases": [
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T17"
      ],
      "applicability": "lesson_has_agreed_objection_channel",
      "opportunity": "objection_event_observed",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "没有异议事件不催促，不制造冲突。"
    },
    {
      "id": "U035",
      "name": "违例与犯规次数",
      "domain": "体育品德",
      "dimension": "体育道德",
      "promptPhases": [
        "P2",
        "P3"
      ],
      "taskIds": [
        "T11"
      ],
      "applicability": "lesson_has_football_rules",
      "opportunity": "explicit_violation_observed",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "按事件计数；无记录不等于整课零犯规。"
    },
    {
      "id": "U036",
      "name": "文明对待对手",
      "domain": "体育品德",
      "dimension": "体育品格",
      "promptPhases": [
        "P1",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T10"
      ],
      "applicability": "lesson_has_opponent",
      "opportunity": "interaction_with_opponent",
      "preferredEvidenceKinds": [
        "direct_observation",
        "teacher_evaluation"
      ],
      "reminderNote": "记录与对手的实际互动。"
    },
    {
      "id": "U037",
      "name": "回应比赛结果",
      "domain": "体育品德",
      "dimension": "体育品格",
      "promptPhases": [
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T14",
        "T21"
      ],
      "applicability": "lesson_has_match",
      "opportunity": "match_result_known",
      "preferredEvidenceKinds": [
        "student_quote",
        "observer_paraphrase",
        "teacher_evaluation",
        "direct_observation"
      ],
      "reminderNote": "保留表情平淡/没有庆祝默认反向且教师可调的规则；不要求学生表现某种情绪。"
    },
    {
      "id": "U038",
      "name": "承认自己的具体过失",
      "domain": "体育品德",
      "dimension": "体育品格",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "taskIds": [
        "T18",
        "T21"
      ],
      "applicability": "always",
      "opportunity": "own_mistake_acknowledgement_opportunity",
      "preferredEvidenceKinds": [
        "student_quote",
        "observer_paraphrase",
        "teacher_evaluation",
        "direct_observation"
      ],
      "reminderNote": "围绕自己的具体过失，允许有来源的评价；无过失机会不催补。"
    }
  ],
  "tasks": [
    {
      "id": "T01",
      "title": "到场与准备",
      "promptPhases": [
        "P0",
        "P1"
      ],
      "action": "观察负责对象是否按约定到场、着装是否符合本课要求，记录事实。",
      "relatedIndicatorIds": [
        "U017",
        "U018"
      ]
    },
    {
      "id": "T02",
      "title": "器材使用与收放",
      "promptPhases": [
        "P0",
        "P1",
        "P2",
        "P3",
        "P5"
      ],
      "action": "在实际布置、使用或收放时，记录对象做了什么。",
      "relatedIndicatorIds": [
        "U020",
        "U021"
      ]
    },
    {
      "id": "T03",
      "title": "热身与自我保护",
      "promptPhases": [
        "P1",
        "P2",
        "P3",
        "P4"
      ],
      "action": "留意规定热身或安全行为，说明所处活动及采取的行动。",
      "relatedIndicatorIds": [
        "U019",
        "U024"
      ]
    },
    {
      "id": "T04",
      "title": "练习量与连续表现",
      "promptPhases": [
        "P1",
        "P2",
        "P3"
      ],
      "action": "有规定量时对照实际完成量；连续活动中分别记录前后表现。",
      "relatedIndicatorIds": [
        "U001",
        "U002"
      ]
    },
    {
      "id": "T05",
      "title": "角色与合作分工",
      "promptPhases": [
        "P0",
        "P1",
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "action": "确认对象本轮分工，观察其履行职责的具体行为。",
      "relatedIndicatorIds": [
        "U003",
        "U029"
      ]
    },
    {
      "id": "T06",
      "title": "进攻技术事件",
      "promptPhases": [
        "P2",
        "P3"
      ],
      "action": "记录一次射门、突破或传接球的情境、动作和结果，成功次数只按真实事件记。",
      "relatedIndicatorIds": [
        "U007",
        "U009"
      ]
    },
    {
      "id": "T07",
      "title": "防守技术事件",
      "promptPhases": [
        "P2",
        "P3"
      ],
      "action": "记录一次防守、守门或抢断等动作及结果，说明实际攻防情境。",
      "relatedIndicatorIds": [
        "U008",
        "U010"
      ]
    },
    {
      "id": "T08",
      "title": "比赛选择与配合",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "action": "观察一次配合或比赛中的无球选择，记下局面和对象行动。",
      "relatedIndicatorIds": [
        "U011",
        "U013"
      ]
    },
    {
      "id": "T09",
      "title": "任务交流与鼓励",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "action": "听一次队伍交流，记录是谁围绕什么任务说了什么或怎样鼓励队友。",
      "relatedIndicatorIds": [
        "U015",
        "U028"
      ]
    },
    {
      "id": "T10",
      "title": "礼仪与对手互动",
      "promptPhases": [
        "P1",
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "action": "留意听讲、赛前赛后礼仪或与对手观众的自然互动，记录真实表现。",
      "relatedIndicatorIds": [
        "U014",
        "U036"
      ]
    },
    {
      "id": "T11",
      "title": "规则与判罚",
      "promptPhases": [
        "P1",
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "action": "出现规则运用、判罚或明确违例时，记录事件与对象回应；各指标机会分别核对。",
      "relatedIndicatorIds": [
        "U006",
        "U033",
        "U035"
      ]
    },
    {
      "id": "T12",
      "title": "发现问题与调整",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "action": "观察或听对象指出什么具体攻防问题、提出什么调整；条件变化时再观察实际改变。",
      "relatedIndicatorIds": [
        "U004",
        "U005",
        "U030"
      ]
    },
    {
      "id": "T13",
      "title": "比赛中的坚持与中断",
      "promptPhases": [
        "P3"
      ],
      "action": "记录持续参与、停下或难以继续的具体过程及已知原因，尊重伤病与合理休息。",
      "relatedIndicatorIds": [
        "U031"
      ]
    },
    {
      "id": "T14",
      "title": "事件或结果后的反应",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "action": "在真实成败事件或比赛结果后，记录对象的行为、表情和有来源的说法。",
      "relatedIndicatorIds": [
        "U027",
        "U037"
      ]
    },
    {
      "id": "T15",
      "title": "保护他人的行动",
      "promptPhases": [
        "P1",
        "P2",
        "P3",
        "P4"
      ],
      "action": "自然出现安全提醒或保护同伴的机会时记录行动，不制造危险。",
      "relatedIndicatorIds": [
        "U025"
      ]
    },
    {
      "id": "T16",
      "title": "伤情处理记录",
      "promptPhases": [
        "P1",
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "action": "仅在真实轻微伤情发生且教师允许时记录处理行为，以安全处置为先。",
      "relatedIndicatorIds": [
        "U026"
      ]
    },
    {
      "id": "T17",
      "title": "表达异议的方式",
      "promptPhases": [
        "P3",
        "P4",
        "P5"
      ],
      "action": "仅在真实异议发生时记录对象是否按约定渠道表达，不引发额外争议。",
      "relatedIndicatorIds": [
        "U034"
      ]
    },
    {
      "id": "T18",
      "title": "面对自己的过失",
      "promptPhases": [
        "P2",
        "P3",
        "P4",
        "P5"
      ],
      "action": "在自然出现的具体过失情境中，记录对象如何说明自己的责任。",
      "relatedIndicatorIds": [
        "U038"
      ]
    },
    {
      "id": "T19",
      "title": "个人锻炼计划",
      "promptPhases": [
        "P4",
        "P5",
        "P6"
      ],
      "action": "在适当交流时听对象说接下来准备练什么、何时做，并注明原话或转述。",
      "relatedIndicatorIds": [
        "U023"
      ]
    },
    {
      "id": "T20",
      "title": "课后任务跟进",
      "promptPhases": [
        "P0",
        "P6"
      ],
      "action": "有已布置任务且获得反馈时，记录完成依据及材料来源。",
      "relatedIndicatorIds": [
        "U022"
      ]
    },
    {
      "id": "T21",
      "title": "短采访或队内复盘",
      "promptPhases": [
        "P2",
        "P4",
        "P5"
      ],
      "action": "在教师允许的暂停或复盘中问：刚才你看到了什么？为什么这样选择？下次准备怎样调整？记录实际回答。",
      "relatedIndicatorIds": [
        "U004",
        "U005",
        "U011",
        "U027",
        "U028",
        "U037",
        "U038"
      ]
    }
  ]
};
