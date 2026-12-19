/**
 * Content of the demo data set (see src/server/demo.ts): teams, people,
 * releases and requirement scripts. Pure data, so the story can be edited
 * without touching the seeding mechanics.
 *
 * Every requirement stops at 已接受 or earlier: scheduling would make the
 * AtomGit sync create real issues, and the demo must never write to AtomGit.
 */
import type { Role } from "@/domain/model";
import type { Action } from "@/domain/workflow";
import type { RequirementInput } from "./schemas";

export const DEMO_TEAMS = {
  pay: "支付中台（演示）",
  fe: "前端研发部（演示）",
  data: "数据平台组（演示）",
  sec: "安全合规部（演示）",
} as const;
export type DemoTeamKey = keyof typeof DEMO_TEAMS;

export interface DemoPerson {
  name: string;
  team?: DemoTeamKey;
  liaison?: boolean;
  roles?: Role[];
}

export const DEMO_PEOPLE = {
  wanglei: { name: "王磊", team: "pay" },
  chenjing: { name: "陈静", team: "pay", liaison: true },
  lina: { name: "李娜", team: "fe" },
  zhangwei: { name: "张伟", team: "fe", liaison: true },
  huanglei: { name: "黄蕾", team: "data" },
  liuyang: { name: "刘洋", team: "data", liaison: true },
  zhaomin: { name: "赵敏", team: "sec" },
  sunhao: { name: "孙浩", team: "sec", liaison: true },
  wuhao: { name: "吴昊", roles: ["rat"] },
  zhengsy: { name: "郑思远", roles: ["rat_chair"] },
} satisfies Record<string, DemoPerson>;
export type DemoPersonKey = keyof typeof DEMO_PEOPLE;

export const DEMO_RELEASES = [
  { key: "v10", name: "v1.0-demo", inDays: 40 },
  { key: "v11", name: "v1.1-demo", inDays: 75 },
] as const;

export type DemoStep =
  | { kind: "action"; by: DemoPersonKey; action: Action }
  /** RAT marks it a duplicate of an earlier demo requirement (by key). */
  | { kind: "duplicate"; by: DemoPersonKey; of: string; reason: string }
  | { kind: "comment"; by: DemoPersonKey; body: string }
  | { kind: "plusOne"; by: DemoPersonKey[] };

export interface DemoRequirement {
  key: string;
  by: DemoPersonKey;
  team: DemoTeamKey;
  /** How long ago it was filed; its history is spread over that span. */
  daysAgo: number;
  input: Omit<RequirementInput, "communityId" | "watcherIds">;
  onBehalfOf?: string;
  watchers?: DemoPersonKey[];
  steps: DemoStep[];
}

const act = (by: DemoPersonKey, action: Action): DemoStep => ({ kind: "action", by, action });
const confirm = (by: DemoPersonKey) => act(by, { type: "confirm" });
const plusOne = (...by: DemoPersonKey[]): DemoStep => ({ kind: "plusOne", by });
const say = (by: DemoPersonKey, body: string): DemoStep => ({ kind: "comment", by, body });

/**
 * The requirement scripts, in creation order (a duplicate must come after
 * its original). `day(n)` is the ISO date n days from today.
 */
export function demoRequirements(day: (offset: number) => string): DemoRequirement[] {
  return [
    {
      key: "mr-sign",
      by: "wanglei",
      team: "pay",
      daysAgo: 26,
      input: {
        title: "MR 支持多人会签审批",
        type: "compliance",
        modules: ["mr"],
        expectedDate: day(30),
        descriptionMd:
          "【背景】\n支付类仓库的变更需满足「两人以上评审」的合规要求，目前只能靠约定。\n\n【期望】\nMR 可配置「至少 N 名指定评审人通过」后才允许合并。\n\n【验收标准】\n1. 仓库管理员可设置会签人数与评审人范围\n2. 未满足会签条件时合并按钮置灰并提示原因",
        value: 5,
        impact: "multi_team",
        urgency: "high",
        urgencyReason: "季度合规审计将检查此项",
      },
      watchers: ["chenjing"],
      steps: [
        confirm("chenjing"),
        plusOne("lina", "zhaomin", "huanglei"),
        say("lina", "前端研发部的发布仓库也有同样的要求，+1。"),
        act("zhengsy", {
          type: "decide",
          outcome: "accepted",
          reason: "合规硬性要求，且影响多个团队，确认 P0。",
          confirmedPriority: "P0",
        }),
      ],
    },
    {
      key: "pipeline-cache",
      by: "lina",
      team: "fe",
      daysAgo: 22,
      input: {
        title: "流水线支持跨分支共享构建缓存",
        type: "improvement",
        modules: ["pipeline"],
        expectedDate: day(45),
        descriptionMd:
          "【背景】\n前端仓库每个特性分支首次构建都要重新安装依赖，平均多耗时 6 分钟。\n\n【期望】\n同一仓库的分支之间可共享依赖缓存，默认从主干继承。\n\n【验收标准】\n1. 新分支首次构建命中主干缓存\n2. 缓存可在流水线设置中手动清除",
        value: 4,
        impact: "platform",
        urgency: "medium",
      },
      steps: [
        confirm("zhangwei"),
        plusOne("wanglei", "huanglei"),
        act("wuhao", {
          type: "decide",
          outcome: "accepted",
          reason: "收益覆盖全平台，构建资源成本也会下降。",
          confirmedPriority: "P1",
        }),
      ],
    },
    {
      key: "artifact-retention",
      by: "huanglei",
      team: "data",
      daysAgo: 20,
      input: {
        title: "制品库按标签配置保留策略",
        type: "feature",
        modules: ["artifact"],
        expectedDate: day(60),
        descriptionMd:
          "【背景】\n数据平台组每天产出大量快照制品，存储配额经常告急。\n\n【期望】\n可按标签或版本号规则自动清理旧制品，例如只保留最近 30 个 snapshot。",
        value: 3,
        impact: "team",
        urgency: "low",
      },
      steps: [
        confirm("liuyang"),
        act("wuhao", {
          type: "decide",
          outcome: "accepted",
          reason: "实现成本低，可随存储治理一起做。",
          confirmedPriority: "P2",
        }),
      ],
    },
    {
      key: "codeowners",
      by: "wanglei",
      team: "pay",
      daysAgo: 12,
      input: {
        title: "代码仓支持 CODEOWNERS 自动指派评审人",
        type: "feature",
        modules: ["repo", "mr"],
        expectedDate: day(50),
        descriptionMd:
          "【背景】\n大型仓库由多个小组共同维护，MR 经常找错评审人。\n\n【期望】\n支持仓库根目录的 CODEOWNERS 文件，按变更路径自动添加评审人。\n\n【验收标准】\n1. 语法兼容常见的 CODEOWNERS 写法\n2. 自动添加的评审人在 MR 中有明确标识",
        value: 4,
        impact: "multi_team",
        urgency: "medium",
      },
      steps: [
        confirm("chenjing"),
        plusOne("lina", "huanglei", "sunhao"),
        say("lina", "前端仓库按目录分了 5 个小组，这个能省很多沟通成本。"),
        say("wuhao", "建议下次例会一起讨论与「会签审批」的联动方式。"),
      ],
    },
    {
      key: "issue-template",
      by: "lina",
      team: "fe",
      daysAgo: 10,
      input: {
        title: "Issue 支持按仓库配置模板",
        type: "feature",
        modules: ["issue"],
        expectedDate: day(40),
        descriptionMd: "【期望】\n仓库可预置缺陷、需求等 Issue 模板，新建时自动填充结构化内容。",
        value: 3,
        impact: "team",
        urgency: "medium",
      },
      steps: [confirm("zhangwei"), plusOne("wanglei")],
    },
    {
      key: "secret-scan",
      by: "zhaomin",
      team: "sec",
      daysAgo: 8,
      input: {
        title: "推送时检测密钥泄露并拦截",
        type: "compliance",
        modules: ["repo", "pipeline"],
        expectedDate: day(20),
        descriptionMd:
          "【背景】\n近一个季度的安全审计发现多起 AccessKey 被提交进代码仓。\n\n【期望】\n推送时扫描常见密钥格式，命中即拒绝推送并提示处理方式。\n\n【验收标准】\n1. 覆盖主流云厂商 AK、私钥、数据库连接串\n2. 支持仓库级白名单，误报可申请豁免",
        value: 5,
        impact: "platform",
        urgency: "critical",
        urgencyReason: "安全审计发现多起 AK 泄露，需尽快止血",
      },
      watchers: ["sunhao"],
      steps: [
        confirm("sunhao"),
        plusOne("wanglei", "chenjing", "lina", "zhangwei", "huanglei", "liuyang"),
        say("wuhao", "影响面大，建议下次例会优先评审。"),
      ],
    },
    {
      key: "mr-pipeline-trend",
      // Filed by a RAT member for another team: skips the liaison's confirmation.
      by: "wuhao",
      team: "data",
      daysAgo: 5,
      onBehalfOf: "数据平台组 黄蕾",
      input: {
        title: "MR 页面展示流水线耗时趋势",
        type: "improvement",
        modules: ["mr", "pipeline"],
        expectedDate: day(55),
        descriptionMd:
          "【背景】\n例会上数据平台组反馈，构建变慢往往要过很久才被发现。\n\n【期望】\nMR 页面展示目标分支最近 20 次流水线耗时曲线，明显变慢时给出提示。",
        value: 3,
        impact: "multi_team",
        urgency: "low",
      },
      steps: [plusOne("huanglei", "lina")],
    },
    {
      key: "log-search",
      // A liaison filing for their own team confirms it by submitting.
      by: "zhangwei",
      team: "fe",
      daysAgo: 4,
      input: {
        title: "流水线日志支持关键字搜索",
        type: "improvement",
        modules: ["pipeline"],
        expectedDate: day(35),
        descriptionMd: "【期望】\n长日志中可按关键字搜索并高亮，支持在多个步骤间跳转。",
        value: 3,
        impact: "platform",
        urgency: "medium",
      },
      steps: [plusOne("lina", "wanglei")],
    },
    {
      key: "dir-permission",
      by: "wanglei",
      team: "pay",
      daysAgo: 15,
      input: {
        title: "支持按目录设置仓库读权限",
        type: "feature",
        modules: ["repo"],
        expectedDate: day(-5),
        descriptionMd: "【期望】\n同一仓库中，部分目录仅对指定成员可见。",
        value: 4,
        impact: "team",
        urgency: "high",
        urgencyReason: "外包团队入场前需要隔离敏感配置目录",
      },
      steps: [
        confirm("chenjing"),
        act("wuhao", {
          type: "decide",
          outcome: "needs_info",
          reason: "需评估对 Git 协议和现有克隆流程的影响。",
          infoRequest: "请说明具体使用场景、涉及目录的规模，以及是否要求对 clone 生效。",
        }),
      ],
    },
    {
      key: "helm-chart",
      by: "huanglei",
      team: "data",
      daysAgo: 18,
      input: {
        title: "制品库支持 Helm Chart",
        type: "feature",
        modules: ["artifact"],
        expectedDate: day(90),
        descriptionMd: "【期望】\n制品库支持托管 Helm Chart，可直接作为 helm repo 使用。",
        value: 3,
        impact: "multi_team",
        urgency: "low",
      },
      steps: [
        confirm("liuyang"),
        act("zhengsy", {
          type: "decide",
          outcome: "deferred",
          reason: "本季度容量已满，下季度初复审。",
          deferredUntil: day(30),
        }),
      ],
    },
    {
      key: "online-ide",
      by: "lina",
      team: "fe",
      daysAgo: 24,
      input: {
        title: "代码仓内置在线 IDE",
        type: "feature",
        modules: ["repo"],
        expectedDate: day(20),
        descriptionMd: "【期望】\n在浏览器中直接编辑、运行和调试仓库代码。",
        value: 2,
        impact: "team",
        urgency: "low",
      },
      steps: [
        confirm("zhangwei"),
        act("zhengsy", {
          type: "decide",
          outcome: "rejected",
          reason: "与平台定位不符，投入过大；建议使用现有 Web IDE 插件方案。",
        }),
      ],
    },
    {
      key: "auto-reviewers",
      by: "zhaomin",
      team: "sec",
      daysAgo: 9,
      input: {
        title: "MR 根据修改目录自动添加评审人",
        type: "feature",
        modules: ["mr"],
        expectedDate: day(40),
        descriptionMd: "【期望】\n安全相关目录的变更自动拉安全组同学评审。",
        value: 4,
        impact: "team",
        urgency: "medium",
      },
      steps: [
        confirm("sunhao"),
        {
          kind: "duplicate",
          by: "wuhao",
          of: "codeowners",
          reason: "与「代码仓支持 CODEOWNERS 自动指派评审人」诉求一致，+1 已合并到原需求。",
        },
      ],
    },
    {
      key: "windows-runner",
      by: "huanglei",
      team: "data",
      daysAgo: 14,
      input: {
        title: "流水线支持 Windows 构建节点",
        type: "feature",
        modules: ["pipeline"],
        expectedDate: day(30),
        descriptionMd: "【期望】\n提供托管的 Windows 构建节点，用于客户端打包。",
        value: 2,
        impact: "team",
        urgency: "medium",
      },
      steps: [act("huanglei", { type: "withdraw", reason: "已改用自建 Runner 解决。" })],
    },
    {
      key: "vague",
      by: "wanglei",
      team: "pay",
      daysAgo: 3,
      input: {
        title: "希望平台更好用一些",
        type: "improvement",
        modules: ["other"],
        expectedDate: day(30),
        descriptionMd: "用起来不太顺手。",
        value: 2,
        impact: "team",
        urgency: "low",
      },
      steps: [
        act("chenjing", {
          type: "return",
          reason: "描述过于笼统，请补充具体场景、期望效果和验收标准后再提交。",
        }),
      ],
    },
    {
      key: "issue-swimlane",
      by: "wanglei",
      team: "pay",
      daysAgo: 2,
      input: {
        title: "Issue 看板支持泳道视图",
        type: "feature",
        modules: ["issue"],
        expectedDate: day(60),
        descriptionMd: "【期望】\n看板可按负责人或优先级分泳道展示。",
        value: 3,
        impact: "team",
        urgency: "low",
      },
      steps: [],
    },
    {
      key: "notify-mr-author",
      by: "lina",
      team: "fe",
      daysAgo: 1,
      input: {
        title: "流水线失败时通知 MR 作者",
        type: "improvement",
        modules: ["pipeline", "mr"],
        expectedDate: day(25),
        descriptionMd: "【期望】\nMR 触发的流水线失败时，站内信和邮件通知 MR 作者。",
        value: 3,
        impact: "platform",
        urgency: "medium",
      },
      steps: [],
    },
    {
      key: "archive-repo",
      by: "zhaomin",
      team: "sec",
      daysAgo: 1,
      input: {
        title: "仓库支持只读归档模式",
        type: "feature",
        modules: ["repo"],
        expectedDate: day(70),
        descriptionMd: "【期望】\n下线项目的仓库可归档为只读，保留历史但禁止推送。",
        value: 2,
        impact: "team",
        urgency: "low",
      },
      steps: [],
    },
  ];
}
