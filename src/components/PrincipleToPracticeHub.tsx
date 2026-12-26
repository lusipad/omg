import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Blocks,
  Bot,
  Building2,
  Car,
  ChevronDown,
  Cog,
  Compass,
  Cpu,
  Fan,
  FolderOpen,
  Play,
  Plus,
  Rocket,
  Search,
  Trash2,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import { UNIVERSAL_ARCHETYPES, type UniversalArchetypeId } from "@contracts/universal-archetypes";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import HelicopterCoaxialLab from "./HelicopterCoaxialLab";
import RocketThrustLab from "./RocketThrustLab";
import RoverInclineLab from "./RoverInclineLab";
import ServoBacklashLab from "./ServoBacklashLab";
import "./PrincipleToPracticeHub.css";
import {
  LEARNING_TOPICS,
  type LearningTopicId,
  type ShowcaseTemplateId,
} from "@/lib/learning-topics";

type ShowcaseFilter = "all" | "aerospace" | "robotics" | "mechanism";

interface ShowcaseCardItem {
  readonly id: ShowcaseTemplateId;
  readonly cover: string;
  readonly group: Exclude<ShowcaseFilter, "all">;
  readonly badge: string;
  readonly title: string;
  readonly summary: string;
  readonly physicsHighlights: string;
  readonly tags: readonly string[];
  readonly icon: LucideIcon;
}

const ARCHETYPE_META: Record<
  UniversalArchetypeId,
  Pick<ShowcaseCardItem, "icon" | "group" | "cover" | "tags">
> = {
  "reusable-tvc-rocket": {
    icon: Rocket,
    group: "aerospace",
    cover: "rocket",
    tags: ["TVC 矢量推力", "MuJoCo 自由基座", "可拆剖面"],
  },
  "rescue-helicopter": {
    icon: Fan,
    group: "aerospace",
    cover: "helicopter",
    tags: ["共轴反转耦合", "MuJoCo 飞行", "多体结构"],
  },
  "oriental-pearl-tower": {
    icon: Building2,
    group: "aerospace",
    cover: "tower",
    tags: ["多级旋转层", "建筑结构", "材质外观"],
  },
  "four-wheel-rover": {
    icon: Car,
    group: "robotics",
    cover: "rover",
    tags: ["四轮独立电驱", "库仑摩擦接触", "坡道试车"],
  },
  "gripper-pick-arm": {
    icon: Bot,
    group: "robotics",
    cover: "arm",
    tags: ["直线导轨", "对夹耦合", "接触抓取"],
  },
  "four-bar-linkage": {
    icon: Cog,
    group: "mechanism",
    cover: "linkage",
    tags: ["球铰闭环", "Grashof 曲柄", "连杆运动学"],
  },
  "spring-suspension-rig": {
    icon: Activity,
    group: "mechanism",
    cover: "spring",
    tags: ["肌腱弹簧阻尼", "欠阻尼收敛", "悬架测试"],
  },
};

const SHOWCASE_ITEMS: readonly ShowcaseCardItem[] = [
  ...UNIVERSAL_ARCHETYPES.map((item) => ({
    id: item.id,
    badge: item.badge,
    title: item.title,
    summary: item.subtitle,
    physicsHighlights: item.physicsHighlights,
    ...ARCHETYPE_META[item.id],
  })),
  {
    id: "gantry-mill",
    cover: "mill",
    group: "mechanism",
    badge: "三轴机床",
    title: "龙门双立柱三轴数控铣床",
    summary: "对称双柱门架与滚珠丝杠三轴联动结构，兼顾高抗弯刚度与大工作台行程。",
    physicsHighlights: "XYZ 正交直线进给 · 龙门双柱框架 · 主轴端面观测点",
    tags: ["三轴联动", "门架刚度", "数控加工"],
    icon: Cpu,
  },
  {
    id: "pmsm-cutaway-drive",
    cover: "pmsm",
    group: "mechanism",
    badge: "机电剖析",
    title: "永磁同步伺服与丝杠解剖总成",
    summary: "硅钢叠片、6 相绕组、N42SH 磁瓦、抱闸、光学码盘与丝杠螺母完整拆解。",
    physicsHighlights: "EDU-40 定转子选件 · OpenModelica 100 ms 阶跃 · L3 机电热分析",
    tags: ["透视解剖", "OpenModelica", "L3 多物理场"],
    icon: Zap,
  },
];

const SHOWCASE_GROUP_LABELS: ReadonlyArray<{ id: ShowcaseFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "aerospace", label: "空天与地标" },
  { id: "robotics", label: "移动与机械臂" },
  { id: "mechanism", label: "机构与机床" },
];

const ENGINEERING_LOOP_STEPS = [
  { num: "01", title: "放置基件", detail: "从空白画布开始，或拆开一台样机" },
  { num: "02", title: "拼装与核料", detail: "沿安装面加件，在 BOM 里核对每个位置" },
  { num: "03", title: "试跑与改件", detail: "观察运动，回到原装配调整零件" },
  { num: "04", title: "保存与复用", detail: "保存作品，或把一组零件封装成总成" },
] as const;

export interface PrincipleToPracticeHubProps {
  visible: boolean;
  activeTopicId: LearningTopicId | null;
  savedMachines: ReadonlyArray<MechanicalAssembly>;
  onSelectTopic: (topicId: LearningTopicId | null) => void;
  onEnterDissect: (topicId: LearningTopicId, drivenWheels?: number) => void;
  onEnterGuidedBuild: (topicId: LearningTopicId) => void;
  onEnterVerify: (topicId: LearningTopicId, mode?: "mujoco" | "l3") => void;
  onStartBlank: () => void;
  onStartCnc: () => void;
  onContinueDrive: () => void;
  hasDriveMotor: boolean;
  onLoadShowcase: (id: ShowcaseTemplateId, targetStage: "build" | "simulate") => void;
  onOpenSaved: (assemblyId: string, targetStage: "build" | "simulate") => void;
  onDeleteSaved: (assemblyId: string) => void;
}

export default function PrincipleToPracticeHub({
  visible,
  activeTopicId,
  savedMachines,
  onSelectTopic,
  onEnterDissect,
  onEnterGuidedBuild,
  onEnterVerify,
  onStartBlank,
  onStartCnc,
  onContinueDrive,
  hasDriveMotor,
  onLoadShowcase,
  onOpenSaved,
  onDeleteSaved,
}: PrincipleToPracticeHubProps) {
  const [collection, setCollection] = useState<"home" | "showcase" | "saved">("home");
  const [filter, setFilter] = useState<ShowcaseFilter>("all");
  const [showcaseQuery, setShowcaseQuery] = useState("");
  const activeTopic = LEARNING_TOPICS.find((topic) => topic.id === activeTopicId);
  const screen = activeTopicId ?? collection;
  const scrollArea = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const previousScreen = useRef(screen);

  useLayoutEffect(() => {
    if (!visible) return;
    const from = previousScreen.current;
    previousScreen.current = screen;
    if (from === screen) return;
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
    if (screen === "home") {
      const trigger = document.getElementById(`studio-open-${from}`);
      (trigger ?? scrollArea.current)?.focus();
    } else {
      backButton.current?.focus({ preventScroll: true });
    }
  }, [screen, visible]);

  function backToExperiments() {
    if (activeTopic) onSelectTopic(null);
    setCollection("home");
  }

  const normalizedQuery = showcaseQuery.trim().toLowerCase();

  const queryMatchedShowcase = useMemo(() => {
    if (!normalizedQuery) return SHOWCASE_ITEMS;
    return SHOWCASE_ITEMS.filter((item) => {
      const haystack = `${item.title} ${item.badge} ${item.summary} ${item.physicsHighlights} ${item.tags.join(" ")}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [normalizedQuery]);

  const filterCounts = useMemo(() => {
    const counts: Record<ShowcaseFilter, number> = {
      all: queryMatchedShowcase.length,
      aerospace: 0,
      robotics: 0,
      mechanism: 0,
    };
    for (const item of queryMatchedShowcase) {
      counts[item.group] += 1;
    }
    return counts;
  }, [queryMatchedShowcase]);

  const visibleShowcaseItems = useMemo(
    () => queryMatchedShowcase.filter((item) => filter === "all" || item.group === filter),
    [queryMatchedShowcase, filter],
  );

  const isFeatured = screen === "home" || screen === "rover";

  return (
    <div ref={scrollArea} hidden={!visible} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus:outline-none">
      <div className="studio-labs">
        {screen !== "home" && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <button
              ref={backButton}
              type="button"
              onClick={backToExperiments}
              className="inline-flex min-h-10 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" /> 返回实验室
            </button>
            {activeTopic && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="studio-labs__topic-steps hidden sm:flex" aria-label="实验推进路径">
                  <span className="is-current">① 原理估算</span>
                  <button type="button" onClick={() => onEnterDissect(activeTopic.id)}>
                    ② {activeTopic.dissectLabel}
                  </button>
                  <button type="button" onClick={() => onEnterVerify(activeTopic.id)}>
                    ③ 运行仿真
                  </button>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm">
                      实验步骤 <ChevronDown className="size-3.5" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => onEnterDissect(activeTopic.id)}>② 拆看结构</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => onEnterGuidedBuild(activeTopic.id)}>动手拼装</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => onEnterVerify(activeTopic.id)}>③ 运行仿真</DropdownMenuItem>
                    {activeTopic.l3Domain && (
                      <DropdownMenuItem onSelect={() => onEnterVerify(activeTopic.id, "l3")}>
                        ④ L3 多物理场曲线
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </div>
        )}

        {screen === "home" && (
          <section aria-labelledby="studio-start" className="studio-labs__section-head">
            <div>
              <h2 id="studio-start">从零构建万物</h2>
              <p className="studio-labs__section-sub">从零件搭起，自动生成物料清单（BOM）。</p>
            </div>
            <div className="studio-labs__links">
              <button id="studio-open-showcase" type="button" onClick={() => setCollection("showcase")}>
                <Blocks size={16} /> 样机库 <em>{SHOWCASE_ITEMS.length}</em>
              </button>
              <button id="studio-open-saved" type="button" onClick={() => setCollection("saved")}>
                <FolderOpen size={16} /> 我的作品
                {savedMachines.length > 0 && <em>{savedMachines.length}</em>}
              </button>
              <button type="button" onClick={onStartBlank}>
                <Plus size={17} /> 空白画布
              </button>
            </div>
          </section>
        )}

        {screen === "home" && (
          <section aria-label="从电机到机床" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/[.05] px-4 py-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <Zap className="size-4 text-primary" /> 从六件电机到三轴机床
              </h2>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">装好机床，选刀、装夹、铣出零件，再把成品装到直线轴或四驱车。</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={onContinueDrive}>{hasDriveMotor ? "继续装配" : "造传动部件"}</Button>
              <Button size="sm" variant="outline" onClick={() => onEnterGuidedBuild("pmsm")}>从零造电机</Button>
              <Button size="sm" onClick={onStartCnc}>从零造 CNC <ArrowRight /></Button>
            </div>
          </section>
        )}

        <div hidden={!isFeatured}>
          <RoverInclineLab onNext={(drivenWheels) => onEnterDissect("rover", drivenWheels)} />
        </div>

        {screen === "home" && (
          <>
            {/* 4-Step Engineering Loop Guide */}
            <nav aria-label="构元四步工程闭环" className="studio-loop">
              <ol className="studio-loop__list">
                {ENGINEERING_LOOP_STEPS.map((step, idx) => (
                  <li key={step.num} className="studio-loop__item" data-active={idx === 0}>
                    <span className="studio-loop__num">{step.num}</span>
                    <div>
                      <strong>{step.title}</strong>
                      <p>{step.detail}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </nav>

            <section aria-labelledby="more-experiments" className="studio-experiments">
              <div className="studio-labs__section-head">
                <div>
                  <h2 id="more-experiments">更多原理实验</h2>
                  <p className="studio-labs__section-sub">
                    先改变一个参数，再拆开样机，看哪些零件影响结果。
                  </p>
                </div>
              </div>

              <div className="studio-experiments__grid">
                {LEARNING_TOPICS.filter((topic) => topic.id !== "rover").map((topic) => (
                  <article key={topic.id} className="studio-experiment-card">
                    <div className="studio-experiment-card__media">
                      <img src={`${import.meta.env.BASE_URL}studio/${topic.id}.webp`} alt="" loading="lazy" />
                      <span className="studio-experiment-card__domain">
                        <topic.icon size={14} aria-hidden="true" />
                        {topic.domainLabel}
                      </span>
                      <span className="studio-experiment-card__solver">{topic.solverTag}</span>
                    </div>

                    <div className="studio-experiment-card__body">
                      <h3>{topic.title}</h3>
                      <p className="studio-experiment-card__question">{topic.shortQuestion}</p>

                      <dl className="studio-experiment-card__meta">
                        <div>
                          <dt>可调变量</dt>
                          <dd>{topic.controllableVars}</dd>
                        </div>
                        <div>
                          <dt>核心观测</dt>
                          <dd>{topic.observableOutputs}</dd>
                        </div>
                      </dl>
                    </div>

                    <div className="studio-experiment-card__footer">
                      <button
                        id={`studio-open-${topic.id}`}
                        type="button"
                        className="studio-experiment-card__primary"
                        onClick={() => onSelectTopic(topic.id)}
                      >
                        做原理实验 <ArrowUpRight size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="studio-experiment-card__secondary"
                        onClick={() => onEnterDissect(topic.id)}
                      >
                        {topic.dissectLabel} <ArrowRight size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          </>
        )}

        {activeTopic?.id === "pmsm" && <ServoBacklashLab onNext={() => onEnterDissect("pmsm")} />}
        {activeTopic?.id === "rocket" && <RocketThrustLab onNext={() => onEnterDissect("rocket")} />}
        {activeTopic?.id === "helicopter" && <HelicopterCoaxialLab onNext={() => onEnterDissect("helicopter")} />}

        {screen === "showcase" && (
          <section aria-labelledby="showcase-heading" className="studio-showcase">
            <div className="studio-showcase__header">
              <div>
                <h2 id="showcase-heading" className="flex items-center gap-3 text-2xl font-semibold sm:text-3xl">
                  <Compass className="text-primary" /> 样机库
                </h2>
                <p className="mt-1.5 text-sm text-muted-foreground">
                  每台样机均为可拆解、可改连接、可直接送入物理引擎仿真的完整起始装配。
                </p>
              </div>
              <label className="studio-showcase__search">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  value={showcaseQuery}
                  aria-label="搜索样机"
                  placeholder="搜索名称、机构类型或物理特性…"
                  onChange={(e) => setShowcaseQuery(e.target.value)}
                />
                {showcaseQuery && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setShowcaseQuery("")}
                  >
                    <X size={14} />
                  </button>
                )}
              </label>
            </div>

            <div role="group" aria-label="按类别筛选样机" className="my-5 flex flex-wrap gap-2">
              {SHOWCASE_GROUP_LABELS.map((f) => (
                <Button
                  key={f.id}
                  size="sm"
                  variant={filter === f.id ? "secondary" : "ghost"}
                  aria-pressed={filter === f.id}
                  onClick={() => setFilter(f.id)}
                >
                  {f.label} <span className="mono ml-1 text-xs opacity-75">({filterCounts[f.id]})</span>
                </Button>
              ))}
            </div>

            {visibleShowcaseItems.length === 0 ? (
              <div className="surface flex flex-col items-center justify-center gap-3 rounded-xl px-6 py-14 text-center">
                <p className="text-sm font-medium text-foreground">未找到匹配「{showcaseQuery}」的样机</p>
                <p className="text-xs text-muted-foreground">试试更换关键词，或切换回全部分类浏览。</p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setShowcaseQuery("");
                    setFilter("all");
                  }}
                >
                  重置筛选条件
                </Button>
              </div>
            ) : (
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {visibleShowcaseItems.map((item) => (
                  <article key={item.id} className="surface studio-showcase__card flex min-w-0 flex-col overflow-hidden">
                    <div className="relative">
                      <img
                        src={`${import.meta.env.BASE_URL}studio/${item.cover}.webp`}
                        alt=""
                        className="aspect-[2.1] w-full object-cover"
                        loading="lazy"
                      />
                      <span className="studio-showcase__badge">{item.badge}</span>
                    </div>
                    <div className="flex flex-1 flex-col p-5">
                      <h3 className="flex items-start gap-2 text-base font-semibold">
                        <item.icon className="mt-0.5 size-[18px] shrink-0 text-primary" />
                        {item.title}
                      </h3>
                      <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{item.summary}</p>
                      <p className="mt-2.5 text-[12px] text-sky-300/90">{item.physicsHighlights}</p>
                      <div className="mb-4 mt-3 flex flex-wrap gap-1.5">
                        {item.tags.map((tag) => (
                          <span key={tag} className="studio-showcase__tag">
                            {tag}
                          </span>
                        ))}
                      </div>
                      <div className="mt-auto flex flex-wrap gap-2 border-t border-border/70 pt-3.5">
                        <Button size="sm" variant="secondary" onClick={() => onLoadShowcase(item.id, "build")}>
                          <Blocks /> 拆解改装
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => onLoadShowcase(item.id, "simulate")}>
                          <Play /> 直接仿真
                        </Button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {screen === "saved" && (
          <section aria-labelledby="saved-machines-heading" className="studio-saved">
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 id="saved-machines-heading" className="flex items-center gap-2.5 text-2xl font-semibold tracking-tight">
                  <FolderOpen className="size-6 text-primary" /> 我的作品
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {savedMachines.length > 0
                    ? `当前工程已保存 ${savedMachines.length} 台机械装配，点击即可恢复零件拓扑与关节指令。`
                    : "在拼装台保存自建或改装后的机械装配，将出现在此处以便随时复算与复用。"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setCollection("showcase")}>
                  <Blocks className="size-4" /> 浏览样机库
                </Button>
                <Button size="sm" onClick={onStartBlank}>
                  <Plus className="size-4" /> 新建空白画布
                </Button>
              </div>
            </div>

            {savedMachines.length === 0 ? (
              <div className="surface flex flex-col items-center justify-center gap-3 rounded-xl px-6 py-14 text-center">
                <FolderOpen className="size-10 text-muted-foreground/60" strokeWidth={1.5} />
                <p className="text-base font-medium text-foreground">本机暂无已保存的作品</p>
                <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
                  你可以从样机库拆解一台现有样机并另存为自己的修订，或从空白画布放置第一个骨架件开始搭建。
                </p>
                <div className="mt-1 flex flex-wrap justify-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setCollection("showcase")}>
                    <Blocks /> 从样机库开始
                  </Button>
                  <Button size="sm" variant="outline" onClick={onStartBlank}>
                    <Plus /> 打开空白画布
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {savedMachines.map((machine) => {
                  const closureCount = machine.closures?.length ?? 0;
                  const cmdCount = Object.keys(machine.commands).length;
                  return (
                    <article
                      key={machine.id}
                      className="surface flex min-w-0 flex-col justify-between gap-4 rounded-xl p-4"
                    >
                      <div className="min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="break-words text-base font-semibold text-foreground">{machine.name}</h3>
                          <span className="shrink-0 rounded border border-border bg-background/70 px-2 py-0.5 text-[11px] text-muted-foreground">
                            {machine.baseMobility === "free" ? "自由基座" : "固定基座"}
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="mono">{machine.nodes.length} 个零件</span>
                          <span>{cmdCount} 个关节指令</span>
                          {closureCount > 0 && <span>{closureCount} 处闭环约束</span>}
                          <span>本地工程已存档</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="secondary" onClick={() => onOpenSaved(machine.id, "build")}>
                            <Blocks /> 拼装编辑
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => onOpenSaved(machine.id, "simulate")}>
                            <Play /> 直接仿真
                          </Button>
                        </div>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={`删除 ${machine.name}`}
                          onClick={() => onDeleteSaved(machine.id)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
