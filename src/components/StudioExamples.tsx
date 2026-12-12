import { useMemo, useState } from "react";
import { ArrowRight, Download, ExternalLink, Search } from "lucide-react";
import { Link } from "react-router";
import { STUDIO_EXAMPLES, studioHref, type StudioExample, type StudioExampleKind } from "@contracts/studio-navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type SolverFilter = "all" | "modelica" | "mujoco" | "factory" | "motion";

const filters: readonly { id: SolverFilter; label: string; compact: string }[] = [
  { id: "all", label: "全部算例", compact: "全部" },
  { id: "modelica", label: "Modelica 机电闭环", compact: "Modelica" },
  { id: "mujoco", label: "MuJoCo 多体物理与机构", compact: "MuJoCo" },
  { id: "factory", label: "产线节拍与加工单元", compact: "产线" },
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

const BENCHMARK_IDS = new Set(["wiring-demo", "inovance-servo", "modelica-feed-axis"]);
const FLAGSHIP_PRIORITY: Record<string, number> = {
  "closed-loop-feed-system": 0,
  "modelica-feed-axis": 1,
  "inovance-servo": 2,
  "wiring-demo": 3,
  "ur5e-pick-place": 10,
  ur5e: 11,
  "so101-follower": 12,
  "composable-milo-mill": 13,
  "cnc-factory": 20,
  "milo-v1-5": 21,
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
  return <li data-example-id={item.id} className="surface relative flex min-w-0 flex-col overflow-hidden rounded-xl transition-colors hover:border-primary/60 focus-within:border-primary/60">
    <img src={assetUrl(item.preview)} alt={`${item.name}预览`} width={800} height={500} loading="lazy" decoding="async"
      className="aspect-[8/5] h-auto w-full border-b bg-background object-contain" />
    <div className="min-w-0 space-y-2 px-4 pt-4 lg:px-5">
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
        <span className={badge.highlight ? "font-medium text-primary" : "text-muted-foreground"}>{badge.label}</span>
        <span className="text-muted-foreground">{item.category}</span>
      </div>
      <h3 className="display-title break-words text-base font-semibold tracking-tight">{item.name}</h3>
      <p className="line-clamp-3 text-[13px] leading-[1.7] text-muted-foreground">{item.description}</p>
    </div>
    <div className="flex min-w-0 flex-1 flex-col justify-end gap-3 p-4 lg:px-5">
      {(item.source || item.author || item.sourceNotes || item.license || item.contourResource) && <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 break-words text-xs leading-5 text-muted-foreground [&_a]:relative [&_a]:z-10 [&_a]:hover:text-foreground">
        {item.source ? <a href={assetUrl(item.source)} target="_blank" rel="noreferrer" aria-label={`${item.name} 来源 · ${item.author || "资料来源"}`}
          className="hover:underline">{item.author || "资料来源"} <ExternalLink className="inline size-3" /></a> :
          item.author && <span className="text-muted-foreground">{item.author}</span>}
        {item.sourceNotes && item.sourceNotes !== item.source ?
          <a href={assetUrl(item.sourceNotes)} target="_blank" rel="noreferrer" aria-label={`${item.name} ${item.license ? "许可说明 · " : ""}${notesLabel}`} className="text-muted-foreground hover:underline">{notesLabel}</a> :
          item.license && <span className="text-muted-foreground">{item.license}</span>}
        {item.contourResource && <Link to={studioHref({ view: "workbench", exampleId: item.id, contour: item.contourResource })}
          className="ml-auto font-medium text-primary hover:underline">试铣圆槽</Link>}
      </p>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <Button asChild variant={badge.highlight ? "default" : "outline"} size="sm" className="h-9 text-[13px] after:absolute after:inset-0">
          <Link to={studioHref({ view: "workbench", exampleId: item.id })} aria-label={`打开示例 ${item.name}`}>打开算例<ArrowRight /></Link>
        </Button>
        {item.download && <a href={assetUrl(item.download)} download={filename === "model.zip" ? `${item.id}.zip` : filename}
          aria-label={`下载 ${item.name} ${format || "文件"}`} className="relative z-10 inline-flex min-h-9 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <Download className="size-3.5" />{format || "下载"}{size && ` · ${size}`}
        </a>}
      </div>
    </div>
  </li>;
}

function ProblemTierSection({
  title,
  items,
}: {
  title: string;
  items: readonly StudioExample[];
}) {
  if (!items.length) return null;
  const gridCols = items.length === 3 ? "md:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";
  return (
    <section className="space-y-3.5">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <ul className={`grid items-stretch gap-4 ${gridCols}`}>
        {items.map((item) => <ExampleCard key={item.id} item={item} />)}
      </ul>
    </section>
  );
}

export default function StudioExamples() {
  const [filter, setFilter] = useState<SolverFilter>("all");
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();

  const matchesSearch = useMemo(() => {
    const base = needle
      ? STUDIO_EXAMPLES.filter((item) =>
          [item.name, item.category, item.description, item.author ?? ""].join(" ").toLowerCase().includes(needle),
        )
      : [...STUDIO_EXAMPLES];
    return [...base].sort(sortPriority);
  }, [needle]);

  const counts = useMemo<Record<SolverFilter, number>>(() => {
    const res: Record<SolverFilter, number> = { all: matchesSearch.length, modelica: 0, mujoco: 0, factory: 0, motion: 0 };
    for (const item of matchesSearch) res[ENGINE_OF_KIND[item.kind]]++;
    return res;
  }, [matchesSearch]);

  const visible = filter === "all"
    ? matchesSearch
    : matchesSearch.filter((item) => ENGINE_OF_KIND[item.kind] === filter);

  const featured = filter === "all" && !needle ? visible.filter((item) => solverTag(item).highlight) : [];
  const remaining = visible.filter((item) => !featured.includes(item));

  return <section aria-labelledby="studio-examples-heading" className="min-w-0 space-y-5 py-2 sm:space-y-6 sm:py-4">
    <header className="flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-baseline gap-4">
        <h1 id="studio-examples-heading" className="display-title text-2xl font-semibold tracking-tight sm:text-3xl">标准算例库</h1>
        <p role="status" className="text-[13px] text-muted-foreground">{filter === "all" && !needle ? "共 " : "当前显示 "}{visible.length} 个算例</p>
      </div>
      <label className="relative block w-full sm:w-80">
        <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" />
        <Input type="search" aria-label="搜索参考工程模板" placeholder="搜索算例、设备或作者"
          className="h-10 bg-card pl-10 text-sm" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
    </header>
    <div role="group" aria-label="按领域筛选示例" className="flex justify-between gap-2 border-b sm:justify-start sm:gap-6">
      {filters.map(({ id, label, compact }) => (
        <button key={id} type="button" aria-label={`${label} ${counts[id]}`} aria-pressed={id === filter} onClick={() => setFilter(id)}
          className="flex min-h-10 items-center gap-2 border-b-2 border-transparent pb-2 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:-outline-offset-2 aria-pressed:border-primary aria-pressed:text-primary sm:text-sm">
          <span className="lg:hidden">{compact}</span>
          <span className="hidden lg:inline">{label}</span>
          <span className="mono hidden text-xs sm:inline">{counts[id]}</span>
        </button>
      ))}
    </div>
    {visible.length === 0 ? (
      <div className="surface flex flex-col items-center gap-4 px-5 py-14">
        <Search className="size-7 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">当前筛选下没有匹配的算例。</p>
        <Button size="sm" variant="outline" onClick={() => { setFilter("all"); setQuery(""); }}>重置筛选</Button>
      </div>
    ) : (
      <div className="space-y-8">
        <ProblemTierSection title="精选算例" items={featured} />
        {filters.filter(({ id }) => id !== "all").map(({ id, label }) => (
          <ProblemTierSection key={id} title={label} items={remaining.filter((item) => ENGINE_OF_KIND[item.kind] === id)} />
        ))}
      </div>
    )}
  </section>;
}
