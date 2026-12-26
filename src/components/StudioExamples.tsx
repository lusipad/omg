import { useMemo, useState } from "react";
import { ArrowRight, Compass, Download, ExternalLink, HelpCircle, RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { Link } from "react-router";
import { STUDIO_EXAMPLES, studioHref, type StudioExample, type StudioExampleKind } from "@contracts/studio-navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type SolverFilter = "all" | "modelica" | "mujoco" | "factory" | "motion";
type ProblemFilter = "all" | "response" | "trajectory" | "contour" | "factory";

const PROBLEM_FILTERS: readonly { id: ProblemFilter; label: string; hint: string }[] = [
  { id: "all", label: "全部问题", hint: "查看全站所有标准算例" },
  { id: "response", label: "看定位与响应", hint: "负载、导程、滤波变化后的位置/转矩/速度响应" },
  { id: "trajectory", label: "看末端轨迹与抓取", hint: "机械臂末端轨迹、夹爪接触与移动底盘运动" },
  { id: "contour", label: "找加工轮廓偏差", hint: "拐角过渡偏移、三轴刀尖轨迹与圆槽切深误差" },
  { id: "factory", label: "看产线节拍与换型", hint: "多工位排产节拍、单机换件与系统级装配联动" },
];

const SOLVER_FILTERS: readonly { id: SolverFilter; label: string; compact: string }[] = [
  { id: "all", label: "全部求解器", compact: "全部" },
  { id: "modelica", label: "Modelica 机电闭环", compact: "Modelica" },
  { id: "mujoco", label: "MuJoCo 多体物理", compact: "MuJoCo" },
  { id: "factory", label: "产线与加工单元", compact: "产线" },
  { id: "motion", label: "运动规划回放", compact: "回放" },
];

const ENGINE_OF_KIND: Record<StudioExampleKind, Exclude<SolverFilter, "all">> = {
  "motion-replay": "motion",
  system: "modelica",
  "linear-assembly": "modelica",
  servo: "modelica",
  wiring: "modelica",
  physics: "mujoco",
  so101: "mujoco",
  mechanism: "mujoco",
  factory: "factory",
  milo: "factory",
};

type ExampleQuestionMeta = {
  problems: readonly Exclude<ProblemFilter, "all">[];
  question: string;
  inputs: string;
  outputs: string;
};

const EXAMPLE_META: Record<string, ExampleQuestionMeta> = {
  "inovance-servo": {
    problems: ["response"],
    question: "负载变重后，100 ms 时转到了哪里？",
    inputs: "目标角 · 负载惯量比",
    outputs: "100 ms 位置与转速曲线",
  },
  "modelica-feed-axis": {
    problems: ["response"],
    question: "换一根丝杠导程或滑台质量，推力与转速怎么变？",
    inputs: "BOM 丝杠导程 · 负载质量",
    outputs: "进给速度 · 转矩 · 轴向推力",
  },
  "closed-loop-feed-system": {
    problems: ["response", "factory"],
    question: "跨品牌换件并接入常闭限位，闭环曲线与实测差多少？",
    inputs: "伺服/丝杠/开关选型 · 录波 CSV",
    outputs: "闭环时序 · 实机对标曲线",
  },
  "wiring-demo": {
    problems: ["response"],
    question: "输入电压抖动时，10 ms 滤波后通道何时翻转？",
    inputs: "可调电压 · 接线与滤波",
    outputs: "24V DI 通道状态与延迟",
  },
  "spring-carriage": {
    problems: ["response"],
    question: "改变推力后，弹簧阻尼滑台如何振荡收敛？",
    inputs: "滑台推力 · 刚度阻尼",
    outputs: "位移与速度时程曲线",
  },
  "plcopen-corner": {
    problems: ["contour"],
    question: "同一 30° 拐角，平滑过渡会偏离指令路径多少？",
    inputs: "Buffered / BlendingHigh 模式",
    outputs: "拐角偏移 · 合成路径速度",
  },
  "milo-v1-5": {
    problems: ["contour"],
    question: "圆槽铣削时，刀尖跟随与铝坯三维切深是否一致？",
    inputs: "G 代码 · 三轴装配 BOM",
    outputs: "刀尖轨迹 · 毛坯去料回放",
  },
  "composable-milo-mill": {
    problems: ["contour", "factory"],
    question: "23 个基本件拼成的三轴铣床，多轴联动与结构配合如何？",
    inputs: "X/Y/Z 位移指令 · 爆炸比例",
    outputs: "三维联动 · 爆炸拓扑视图",
  },
  "cnc-factory": {
    problems: ["factory", "contour"],
    question: "替换一台机床的轴电机或批次，整批节拍与圆槽偏差怎么变？",
    inputs: "双产线批次 · 电机选型 · NC",
    outputs: "整批完工节拍 · 三轴轮廓误差",
  },
  "ur5e-pick-place": {
    problems: ["trajectory"],
    question: "六轴臂协同平行夹爪取放，工件接触与搬运是否稳定？",
    inputs: "关节轨迹 · 夹爪开合指令",
    outputs: "工件位姿 · 接触抓取回放",
  },
  ur5e: {
    problems: ["trajectory"],
    question: "从 home 姿态驱动肩部关节，工具法兰划出什么空间轨迹？",
    inputs: "六自由度关节控制量",
    outputs: "工具法兰三维运动轨迹",
  },
  "so101-follower": {
    problems: ["trajectory"],
    question: "改一个示教关键帧，夹爪实际关节响应和指令差多少？",
    inputs: "采购 BOM · 六关节路点",
    outputs: "夹爪轨迹 · 指令/反馈曲线",
  },
  "robotiq-2f85": {
    problems: ["trajectory"],
    question: "改变开合指令后，自适应平行指垫如何接触工件？",
    inputs: "开合控制量 (0–255)",
    outputs: "指垫位置 · 接触响应",
  },
  "turtlebot3-burger": {
    problems: ["trajectory"],
    question: "改变左右轮速差，差速底盘实际走出怎样的路径？",
    inputs: "左右轮速度指令",
    outputs: "车身轨迹 · 地面接触状态",
  },
  "open-duck-mini-v2": {
    problems: ["trajectory"],
    question: "头部关节转动 0.25 rad，左侧天线支架移动了多少？",
    inputs: "多关节位置控制量",
    outputs: "双足机构姿态与末端位移",
  },
  lekiwi: {
    problems: ["trajectory"],
    question: "固定三轮底盘后，机械臂受重力时夹爪位置如何变化？",
    inputs: "URDF 初始姿态 · 重力载荷",
    outputs: "夹爪空间位移曲线",
  },
  "barkour-v0": {
    problems: ["trajectory"],
    question: "从站姿保持关节目标，足部触地后机身高度变化多少？",
    inputs: "12 关节站姿控制量",
    outputs: "机身高度 · 足地接触响应",
  },
};

function getExampleMeta(item: StudioExample): ExampleQuestionMeta {
  if (EXAMPLE_META[item.id]) return EXAMPLE_META[item.id]!;
  const engine = ENGINE_OF_KIND[item.kind];
  if (engine === "factory") {
    return { problems: ["factory"], question: `调整 ${item.name} 的工况参数后，节拍或加工结果如何变化？`, inputs: "产线 / 程序参数", outputs: "节拍与轨迹回放" };
  }
  if (engine === "mujoco") {
    return { problems: ["trajectory"], question: `驱动 ${item.name} 的关节或执行器，三维姿态与轨迹如何变化？`, inputs: "关节 / 执行器指令", outputs: "三维姿态与位移曲线" };
  }
  if (engine === "motion") {
    return { problems: ["contour"], question: `比较不同规划参数下，${item.name} 的轨迹偏差与速度如何变化？`, inputs: "运动规划指令", outputs: "轨迹偏差与速度曲线" };
  }
  return { problems: ["response"], question: `改变 ${item.name} 的负载或驱动参数，动态响应曲线如何变化？`, inputs: "驱动与负载参数", outputs: "时域响应曲线" };
}

const BENCHMARK_IDS = new Set(["wiring-demo", "inovance-servo", "modelica-feed-axis"]);
const FLAGSHIP_PRIORITY: Record<string, number> = {
  "closed-loop-feed-system": 0,
  "inovance-servo": 1,
  "modelica-feed-axis": 2,
  "wiring-demo": 3,
  "ur5e-pick-place": 10,
  ur5e: 11,
  "so101-follower": 12,
  "composable-milo-mill": 13,
  "cnc-factory": 20,
  "milo-v1-5": 21,
  "plcopen-corner": 22,
};

function sortPriority(a: StudioExample, b: StudioExample): number {
  const pa = FLAGSHIP_PRIORITY[a.id] ?? 99;
  const pb = FLAGSHIP_PRIORITY[b.id] ?? 99;
  return pa - pb;
}

function solverTag(item: StudioExample): { label: string; highlight?: boolean } {
  if (item.id === "closed-loop-feed-system") return { label: "Modelica · 全闭环对标", highlight: true };
  if (item.id === "ur5e-pick-place") return { label: "MuJoCo · 组合取放工位", highlight: true };
  if (item.id === "cnc-factory") return { label: "产线节拍 · 三轴轮廓", highlight: true };
  if (BENCHMARK_IDS.has(item.id)) return { label: "Modelica · 单机理基准" };
  switch (item.kind) {
    case "mechanism": return { label: "三维机构 · 爆炸图" };
    case "physics":
    case "so101": return { label: "MuJoCo 多体物理" };
    case "milo": return { label: "G 代码三维切削" };
    case "factory": return { label: "产线节拍 · 轮廓" };
    case "linear-assembly": return { label: "Modelica 进给核" };
    case "servo": return { label: "Modelica 伺服" };
    case "wiring": return { label: "24V 逻辑与滤波" };
    case "system": return { label: "Modelica WASM 闭环" };
    case "motion-replay": return { label: "PLCopen · 指令轨迹" };
  }
}

function assetUrl(path: string) {
  return /^https?:\/\//i.test(path) ? path : import.meta.env.BASE_URL + path;
}

function ExampleCard({ item }: { item: StudioExample }) {
  const filename = item.download?.split(/[?#]/, 1)[0].split("/").pop();
  const format = filename?.split(".").pop()?.toUpperCase();
  const size = item.bytes === undefined ? "" : item.bytes < 1_048_576 ? `${Math.ceil(item.bytes / 1024)} KiB` : `${(item.bytes / 1_048_576).toFixed(1)} MiB`;
  const notesLabel = item.license || (item.source ? "资料说明" : "来源与许可");
  const badge = solverTag(item);
  const meta = getExampleMeta(item);

  return (
    <li
      data-example-id={item.id}
      className="surface-interactive group relative flex min-w-0 flex-col overflow-hidden rounded-xl"
    >
      <div className="border-b border-border/70 bg-primary/[0.04] px-4 py-2.5 lg:px-5">
        <p className="flex items-start gap-1.5 text-xs font-medium leading-5 text-foreground/95">
          <HelpCircle className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>{meta.question}</span>
        </p>
      </div>

      <div className="relative overflow-hidden border-b bg-background">
        <img
          src={assetUrl(item.preview)}
          alt={`${item.name}预览`}
          width={800}
          height={500}
          loading="lazy"
          decoding="async"
          className="aspect-[8/5] h-auto w-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
        />
      </div>

      <div className="min-w-0 space-y-2.5 px-4 pt-3.5 lg:px-5">
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className={badge.highlight ? "font-semibold text-primary" : "text-muted-foreground"}>
              {badge.label}
            </span>
            <span className="rounded border border-border/80 bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium text-foreground/80">
              {item.category}
            </span>
          </span>
          <span className="text-muted-foreground">独立试跑</span>
        </div>
        <h3 className="display-title break-words text-base font-semibold tracking-tight group-hover:text-primary transition-colors">
          {item.name}
        </h3>
        <p className="line-clamp-2 text-[12.5px] leading-[1.65] text-muted-foreground">{item.description}</p>

        <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 rounded-lg border border-border/70 bg-background/50 px-2.5 py-2 text-[11px] leading-4">
          <dt className="font-medium text-muted-foreground">输入</dt>
          <dd className="truncate text-foreground/90" title={meta.inputs}>{meta.inputs}</dd>
          <dt className="font-medium text-muted-foreground">输出</dt>
          <dd className="truncate text-primary/95" title={meta.outputs}>{meta.outputs}</dd>
        </dl>
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-end gap-3 p-4 lg:px-5">
        {(item.source || item.author || item.sourceNotes || item.license || item.contourResource) && (
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 break-words text-[11px] leading-5 text-muted-foreground [&_a]:relative [&_a]:z-10 [&_a]:hover:text-foreground">
            {item.source ? (
              <a
                href={assetUrl(item.source)}
                target="_blank"
                rel="noreferrer"
                aria-label={`${item.name} 来源 · ${item.author || "资料来源"}`}
                className="hover:underline"
              >
                {item.author || "资料来源"} <ExternalLink className="inline size-3" />
              </a>
            ) : (
              item.author && <span className="text-muted-foreground">{item.author}</span>
            )}
            {item.sourceNotes && item.sourceNotes !== item.source ? (
              <a
                href={assetUrl(item.sourceNotes)}
                target="_blank"
                rel="noreferrer"
                aria-label={`${item.name} ${item.license ? "许可说明 · " : ""}${notesLabel}`}
                className="text-muted-foreground hover:underline"
              >
                {notesLabel}
              </a>
            ) : (
              item.license && <span className="text-muted-foreground">{item.license}</span>
            )}
            {item.contourResource && (
              <Link
                to={studioHref({ view: "workbench", exampleId: item.id, contour: item.contourResource })}
                className="ml-auto font-medium text-primary hover:underline"
              >
                试铣圆槽
              </Link>
            )}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <Button
            asChild
            variant={badge.highlight ? "default" : "outline"}
            size="sm"
            className="h-9 text-[13px] after:absolute after:inset-0"
          >
            <Link to={studioHref({ view: "workbench", exampleId: item.id })} aria-label={`打开示例 ${item.name}`}>
              独立试跑算例 <ArrowRight />
            </Link>
          </Button>
          {item.download && (
            <a
              href={assetUrl(item.download)}
              download={filename === "model.zip" ? `${item.id}.zip` : filename}
              aria-label={`下载 ${item.name} ${format || "文件"}`}
              className="relative z-10 inline-flex min-h-9 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <Download className="size-3.5" />
              {format || "下载"}
              {size && ` · ${size}`}
            </a>
          )}
        </div>
      </div>
    </li>
  );
}

function ProblemTierSection({
  title,
  subtitle,
  items,
}: {
  title: string;
  subtitle?: string;
  items: readonly StudioExample[];
}) {
  if (!items.length) return null;
  const gridCols = items.length === 3 ? "md:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";
  return (
    <section className="space-y-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {subtitle && <span className="text-xs text-muted-foreground">{subtitle}</span>}
      </div>
      <ul className={`grid items-stretch gap-4 ${gridCols}`}>
        {items.map((item) => (
          <ExampleCard key={item.id} item={item} />
        ))}
      </ul>
    </section>
  );
}

export default function StudioExamples() {
  const [problem, setProblem] = useState<ProblemFilter>("all");
  const [solver, setSolver] = useState<SolverFilter>("all");
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();

  const matchesSearch = useMemo(() => {
    const base = needle
      ? STUDIO_EXAMPLES.filter((item) => {
          const meta = getExampleMeta(item);
          return [item.name, item.category, item.description, item.author ?? "", meta.question, meta.inputs, meta.outputs]
            .join(" ")
            .toLowerCase()
            .includes(needle);
        })
      : [...STUDIO_EXAMPLES];
    return [...base].sort(sortPriority);
  }, [needle]);

  const problemCounts = useMemo<Record<ProblemFilter, number>>(() => {
    const res: Record<ProblemFilter, number> = { all: matchesSearch.length, response: 0, trajectory: 0, contour: 0, factory: 0 };
    for (const item of matchesSearch) {
      for (const p of getExampleMeta(item).problems) res[p]++;
    }
    return res;
  }, [matchesSearch]);

  const afterProblem = useMemo(
    () =>
      problem === "all"
        ? matchesSearch
        : matchesSearch.filter((item) => getExampleMeta(item).problems.includes(problem)),
    [matchesSearch, problem],
  );

  const solverCounts = useMemo<Record<SolverFilter, number>>(() => {
    const res: Record<SolverFilter, number> = { all: afterProblem.length, modelica: 0, mujoco: 0, factory: 0, motion: 0 };
    for (const item of afterProblem) res[ENGINE_OF_KIND[item.kind]]++;
    return res;
  }, [afterProblem]);

  const visible = useMemo(
    () =>
      solver === "all"
        ? afterProblem
        : afterProblem.filter((item) => ENGINE_OF_KIND[item.kind] === solver),
    [afterProblem, solver],
  );

  const hasActiveFilters = problem !== "all" || solver !== "all" || Boolean(needle);
  const featured = !hasActiveFilters ? visible.filter((item) => solverTag(item).highlight) : [];
  const remaining = visible.filter((item) => !featured.includes(item));
  const activeProblemMeta = PROBLEM_FILTERS.find((f) => f.id === problem);

  return (
    <section aria-labelledby="studio-examples-heading" className="min-w-0 space-y-5 py-2 sm:space-y-6 sm:py-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 id="studio-examples-heading" className="display-title text-2xl font-semibold tracking-tight sm:text-3xl">
              标准算例库
            </h1>
            <p role="status" className="text-[13px] text-muted-foreground">
              {hasActiveFilters ? `匹配 ${visible.length} / ${STUDIO_EXAMPLES.length} 个算例` : `共 ${visible.length} 个可独立试跑算例`}
            </p>
          </div>
          <p className="text-xs leading-5 text-muted-foreground sm:text-[13px]">
            先按你想回答的工程问题挑选，也可叠加求解器或关键词精确筛选。点击任一算例进入独立沙盒试跑，不覆盖当前本机工程。
          </p>
        </div>
        <label className="relative block w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label="搜索参考工程模板"
            placeholder="搜索工程问题、模型、设备或作者…"
            className="h-10 bg-card pl-10 text-sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </header>

      {/* Dual-dimension filter panel */}
      <div className="surface space-y-3 p-3.5 sm:p-4">
        {/* Layer 1: Problem-oriented discovery */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground/90">
              <Compass className="size-3.5 text-primary" />
              按工程问题浏览
            </span>
            {activeProblemMeta && (
              <span className="text-[11px] text-muted-foreground">{activeProblemMeta.hint}</span>
            )}
          </div>
          <div role="group" aria-label="按工程问题筛选算例" className="flex flex-wrap gap-1.5">
            {PROBLEM_FILTERS.map((item) => {
              const selected = problem === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setProblem(item.id)}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    selected
                      ? "border-primary/60 bg-primary/15 text-primary shadow-sm"
                      : "border-border/80 bg-background/50 text-muted-foreground hover:border-border hover:bg-accent/50 hover:text-foreground"
                  }`}
                >
                  <span>{item.label}</span>
                  <span className={`mono rounded px-1 text-[10px] ${selected ? "bg-primary/20 text-primary" : "bg-muted text-muted-foreground"}`}>
                    {problemCounts[item.id]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Layer 2: Solver engine refinement */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <div role="group" aria-label="按领域筛选示例" className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
              <SlidersHorizontal className="size-3" />
              求解器：
            </span>
            {SOLVER_FILTERS.map(({ id, label, compact }) => {
              const active = id === solver;
              const count = solverCounts[id];
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={`${label} ${count}`}
                  aria-pressed={active}
                  onClick={() => setSolver(id)}
                  className={`inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "bg-secondary text-foreground ring-1 ring-primary/40"
                      : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                  }`}
                >
                  <span className="lg:hidden">{compact}</span>
                  <span className="hidden lg:inline">{label}</span>
                  <span className="mono text-[10px] opacity-75">{count}</span>
                </button>
              );
            })}
          </div>

          {hasActiveFilters && (
            <Button
              size="sm"
              variant="ghost"
              className="h-8 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                setProblem("all");
                setSolver("all");
                setQuery("");
              }}
            >
              <RotateCcw className="size-3" />
              重置筛选
            </Button>
          )}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="surface flex flex-col items-center gap-4 px-5 py-14 text-center">
          <Search className="size-7 text-muted-foreground" />
          <div className="space-y-1">
            <p className="text-sm font-medium">当前问题与求解器组合下没有匹配的算例</p>
            <p className="text-xs text-muted-foreground">尝试切换求解器为「全部」或清空搜索词。</p>
          </div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setProblem("all");
              setSolver("all");
              setQuery("");
            }}
          >
            重置全部筛选
          </Button>
        </div>
      ) : hasActiveFilters ? (
        <ProblemTierSection
          title={problem === "all" ? "匹配算例" : `${activeProblemMeta?.label ?? "匹配算例"}`}
          subtitle={solver === "all" ? undefined : SOLVER_FILTERS.find((s) => s.id === solver)?.label}
          items={visible}
        />
      ) : (
        <div className="space-y-8">
          <ProblemTierSection
            title="精选全流程算例"
            subtitle="覆盖机电闭环对标、机器人取放工位与双产线三轴加工"
            items={featured}
          />
          {SOLVER_FILTERS.filter(({ id }) => id !== "all").map(({ id, label }) => {
            const tierItems = remaining.filter((item) => ENGINE_OF_KIND[item.kind] === id);
            return <ProblemTierSection key={id} title={label} items={tierItems} />;
          })}
        </div>
      )}
    </section>
  );
}
