import { useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  Blocks,
  Bot,
  Building2,
  Car,
  Cog,
  Compass,
  Cpu,
  Eye,
  Fan,
  Flame,
  Play,
  Plus,
  Rocket,
  Sparkles,
  Trash2,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import { FROM_ZERO_LABS, type FromZeroLabId } from "@contracts/physics-explainer";
import { UNIVERSAL_ARCHETYPES, type UniversalArchetypeId } from "@contracts/universal-archetypes";
import { Button } from "@/components/ui/button";
import type { L3BenchDomain } from "./L3MultiphysicsBench";

export type ShowcaseTemplateId = UniversalArchetypeId | "gantry-mill" | "pmsm-cutaway-drive";

type ShowcaseFilter = "all" | "aerospace" | "robotics" | "mechanism";

interface ShowcaseCardItem {
  readonly id: ShowcaseTemplateId;
  readonly group: Exclude<ShowcaseFilter, "all">;
  readonly badge: string;
  readonly domain: string;
  readonly title: string;
  readonly summary: string;
  readonly icon: LucideIcon;
}

const ARCHETYPE_ICON: Record<UniversalArchetypeId, { icon: LucideIcon; group: Exclude<ShowcaseFilter, "all"> }> = {
  "reusable-tvc-rocket": { icon: Rocket, group: "aerospace" },
  "rescue-helicopter": { icon: Fan, group: "aerospace" },
  "oriental-pearl-tower": { icon: Building2, group: "aerospace" },
  "four-wheel-rover": { icon: Car, group: "robotics" },
  "gripper-pick-arm": { icon: Bot, group: "robotics" },
  "four-bar-linkage": { icon: Cog, group: "mechanism" },
  "spring-suspension-rig": { icon: Activity, group: "mechanism" },
};

const SHOWCASE_ITEMS: readonly ShowcaseCardItem[] = [
  ...UNIVERSAL_ARCHETYPES.map((item) => {
    const meta = ARCHETYPE_ICON[item.id];
    return {
      id: item.id,
      group: meta.group,
      badge: item.badge,
      domain: item.category === "flagship" ? "空天 / 地标" : "典型机构",
      title: item.title,
      summary: item.subtitle,
      icon: meta.icon,
    };
  }),
  {
    id: "gantry-mill",
    group: "mechanism",
    badge: "数控机床",
    domain: "精密加工",
    title: "龙门双立柱三轴数控铣床",
    summary: "对称双柱门架与滚珠丝杠三轴联动结构，兼顾高抗弯刚度与大工作台行程。",
    icon: Cpu,
  },
  {
    id: "pmsm-cutaway-drive",
    group: "mechanism",
    badge: "内部解剖",
    domain: "伺服传动",
    title: "永磁同步伺服与丝杠解剖总成",
    summary: "硅钢叠片、6 相绕组、N42SH 磁瓦、抱闸、光学码盘与全闭环光栅尺完整拆解。",
    icon: Zap,
  },
];

const SHOWCASE_FILTERS: ReadonlyArray<{ id: ShowcaseFilter; label: string }> = [
  { id: "all", label: `全部 (${SHOWCASE_ITEMS.length})` },
  { id: "aerospace", label: "空天与地标" },
  { id: "robotics", label: "移动与机械臂" },
  { id: "mechanism", label: "机构与机床" },
];

export interface StudioStartGalleryProps {
  savedMachines: ReadonlyArray<MechanicalAssembly>;
  onStartBlank: () => void;
  onStartGuidedLab: (labId: FromZeroLabId) => void;
  onLoadShowcase: (id: ShowcaseTemplateId, targetStage: "build" | "simulate") => void;
  onOpenL3Bench?: (domain: L3BenchDomain) => void;
  onInspectCutaway?: (domain: L3BenchDomain) => void;
  onOpenSaved: (assemblyId: string, targetStage: "build" | "simulate") => void;
  onDeleteSaved: (assemblyId: string) => void;
}

export default function StudioStartGallery({
  savedMachines,
  onStartBlank,
  onStartGuidedLab,
  onLoadShowcase,
  onOpenL3Bench,
  onInspectCutaway,
  onOpenSaved,
  onDeleteSaved,
}: StudioStartGalleryProps) {
  const [filter, setFilter] = useState<ShowcaseFilter>("all");

  const visibleShowcase = useMemo(
    () => (filter === "all" ? SHOWCASE_ITEMS : SHOWCASE_ITEMS.filter((item) => item.group === filter)),
    [filter],
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl space-y-5 p-3 sm:p-5">
        {/* Section 1: Compact Start From Zero Hero + 3 Guided Labs */}
        <section aria-labelledby="start-from-zero-heading" className="space-y-2.5">
          <div>
            <h2 id="start-from-zero-heading" className="flex items-center gap-2 text-sm font-semibold text-foreground sm:text-base">
              <Sparkles className="size-4 text-primary" />
              从零开始造物
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              从空白画布自由组合零件，或按分步引导从第一颗电机搭出完整载具与物理验证闭环。
            </p>
          </div>

          {/* Horizontal Compact Blank Canvas Strip */}
          <div className="surface flex flex-wrap items-center justify-between gap-3 border-primary/35 bg-primary/[0.06] px-4 py-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-primary/20 px-2 py-0.5 text-[11px] font-medium text-primary">
                  自由创造 · 0 件起步
                </span>
                <h3 className="text-sm font-semibold text-foreground">空白画布</h3>
              </div>
              <p className="text-xs text-muted-foreground">
                不设约束，用电机、铰链、型材与 13 类参数化原语自由拼装，随时封装总成并在 MuJoCo 中试车。
              </p>
            </div>
            <Button size="sm" className="h-8 shrink-0 text-xs" onClick={onStartBlank}>
              <Plus className="size-3.5" />
              新建空白作品
              <ArrowRight className="size-3.5" />
            </Button>
          </div>

          {/* 3-Column Compact Guided Labs */}
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            {FROM_ZERO_LABS.map((lab) => (
              <div key={lab.id} className="surface flex flex-col justify-between gap-2.5 p-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                      分步实验
                    </span>
                    <span className="mono truncate text-[10px] text-muted-foreground">
                      {lab.recommendedArena === "launch_complex" ? "发射场空域" : "10° 摩擦斜坡"}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-foreground">
                    {lab.title.replace(/^实验\s*\d+：/, "")}
                  </h3>
                  <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{lab.summary}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 w-full justify-between text-xs"
                  onClick={() => onStartGuidedLab(lab.id)}
                >
                  <span>开始分步搭建</span>
                  <ArrowRight className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </section>

        {/* Section 2: Saved Local Machines (shown when user has saved items) */}
        {savedMachines.length > 0 && (
          <section aria-labelledby="saved-machines-heading" className="space-y-2.5">
            <h2 id="saved-machines-heading" className="text-sm font-semibold text-foreground">
              我的本地作品 ({savedMachines.length})
            </h2>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {savedMachines.map((m) => (
                <div key={m.id} className="surface flex flex-col justify-between gap-2 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-foreground">{m.name}</h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {m.nodes.length} 个零件 · {Object.keys(m.commands).length} 个可动自由度
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label={`删除 ${m.name}`}
                      className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                      onClick={() => onDeleteSaved(m.id)}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onOpenSaved(m.id, "build")}>
                      <Blocks className="size-3" /> 继续拼装
                    </Button>
                    <Button size="sm" className="h-7 text-xs" onClick={() => onOpenSaved(m.id, "simulate")}>
                      <Play className="size-3" /> 运行仿真
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Section 3: Unified Showcase Archetypes with Filter Pills */}
        <section aria-labelledby="showcase-gallery-heading" className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="showcase-gallery-heading" className="flex items-center gap-2 text-sm font-semibold text-foreground sm:text-base">
                <Compass className="size-4 text-primary" />
                精选成品样机
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                一键运行真实刚体动力学仿真，或拆开进入拼装设计增删零件与导出 BOM。
              </p>
            </div>
            <div role="tablist" aria-label="按类别筛选成品样机" className="flex flex-wrap gap-1 rounded-md border bg-background/60 p-0.5">
              {SHOWCASE_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={filter === f.id}
                  onClick={() => setFilter(f.id)}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    filter === f.id
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {visibleShowcase.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.id} className="surface flex flex-col justify-between gap-2.5 p-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded bg-primary/15 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                        <Icon className="size-3" /> {item.badge}
                      </span>
                      <span className="text-[11px] text-muted-foreground">{item.domain}</span>
                    </div>
                    <h3 className="text-sm font-semibold leading-snug text-foreground">{item.title}</h3>
                    <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{item.summary}</p>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                    <Button size="sm" className="h-7 px-2 text-xs" onClick={() => onLoadShowcase(item.id, "simulate")}>
                      <Play className="size-3" /> 运行物理
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2 text-xs"
                      onClick={() => onLoadShowcase(item.id, "build")}
                    >
                      拆解改装
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Section 4: L3 Deep Multi-Physics & Cutaway Verification */}
        {(onOpenL3Bench || onInspectCutaway) && (
          <section aria-labelledby="l3-flagships-heading" className="space-y-2.5 border-t pt-4">
            <div>
              <h2 id="l3-flagships-heading" className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <Zap className="size-4 text-amber-400" />
                L3 多物理场求解与透视解剖
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                耦合高阶非线性微分方程求解器与可爆炸透视的内部机电/箭体剖面模型。
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              <div className="surface flex flex-col justify-between gap-2.5 border-sky-500/35 bg-sky-500/[0.05] p-3.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded bg-sky-500/20 px-2 py-0.5 text-[11px] font-medium text-sky-300">
                      <Zap className="size-3" /> 伺服机电热耦合
                    </span>
                    <span className="mono text-[11px] text-muted-foreground">36件剖面 · 20kHz</span>
                  </div>
                  <h3 className="text-sm font-semibold text-foreground">永磁同步伺服 + 滚珠丝杠</h3>
                  <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                    弱磁饱和、三节点温升退磁、过象限背隙与 Stribeck 低速爬行联动内部冲片、绕组与抱闸剖面。
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {onOpenL3Bench && (
                    <Button size="sm" className="h-7 text-xs" onClick={() => onOpenL3Bench("pmsm")}>
                      <Zap className="size-3" /> 多物理场台
                    </Button>
                  )}
                  {onInspectCutaway && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onInspectCutaway("pmsm")}>
                      <Eye className="size-3" /> 透视爆炸图
                    </Button>
                  )}
                </div>
              </div>

              <div className="surface flex flex-col justify-between gap-2.5 border-amber-500/35 bg-amber-500/[0.05] p-3.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                      <Flame className="size-3" /> 空天变质量热气动
                    </span>
                    <span className="mono text-[11px] text-muted-foreground">39件剖面 · 双体回收</span>
                  </div>
                  <h3 className="text-sm font-semibold text-foreground">两级可回收矢量液体火箭</h3>
                  <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                    1976 标准大气、Max-Q 节流、背压分离、推进剂晃动摆及一级 Hover-Slam 软着陆全任务仿真。
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {onOpenL3Bench && (
                    <Button size="sm" className="h-7 text-xs" onClick={() => onOpenL3Bench("rocket")}>
                      <Flame className="size-3" /> 多物理场台
                    </Button>
                  )}
                  {onInspectCutaway && (
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onInspectCutaway("rocket")}>
                      <Eye className="size-3" /> 透视爆炸图
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
