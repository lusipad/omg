import { useMemo, useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, ArrowRight, Blocks, FolderPlus, RotateCcw, ShieldCheck, SlidersHorizontal } from "lucide-react";
import ProductLayout from "@/components/ProductLayout";
import PageHeader from "@/components/PageHeader";
import StatusBadge from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { trpc } from "@/providers/trpc";
import { calculateModule, type CalculationResult, type ModuleKey } from "@contracts/engineering";
import { defaultConfiguration, type ModuleField } from "@contracts/module-catalog";
import { cn } from "@/lib/utils";

const diagrams = {
  linear_axis: (
    <>
      <path d="M22 82h216v9H22zM29 47h14v35H29zM212 47h14v35h-14zM43 59h169v10H43zM43 77h169" />
      {Array.from({ length: 23 }, (_, i) => <path key={i} d={`M${48 + i * 7} 59l-4 10`} />)}
      <path fill="#22272f" stroke="currentColor" d="M94 41h72v10H94zM102 51h56v30h-56zM109 59h42v10h-42z" />
      <path stroke="currentColor" d="M78 28h104m-97-5-7 5 7 5m90-10 7 5-7 5" />
    </>
  ),
  rotary_joint: (
    <>
      <path d="M60 94h86v7H60zM72 94V55a30 30 0 0 1 60 0v39M76 86h52" />
      <path fill="#22272f" d="M96 34l87-15a12 12 0 0 1 7 23l-80 34a22 22 0 1 1-14-42Z" />
      <circle cx="186" cy="31" r="6" />
      <circle cx="102" cy="55" r="16" stroke="currentColor" />
      <circle cx="102" cy="55" r="6" />
      <path stroke="currentColor" d="M58 66A45 45 0 0 1 113 11m-5-6 6 6-8 4" />
    </>
  ),
  drive_wheel: (
    <>
      <path d="M46 38h68v39H46l-7-7V45zM114 33h18v49h-18zM132 50h32v15h-32M48 44v27m9-23h49m-49 9h49m-49 9h49" />
      <circle cx="178" cy="57" r="45" fill="#161a20" />
      <circle cx="178" cy="57" r="41" strokeWidth="4" strokeDasharray="4 4" />
      <circle cx="178" cy="57" r="32" />
      <circle cx="178" cy="57" r="24" stroke="currentColor" />
      <circle cx="178" cy="57" r="9" />
      {Array.from({ length: 8 }, (_, i) => <circle key={i} cx="178" cy="40" r="2" transform={`rotate(${i * 45} 178 57)`} />)}
      <path stroke="currentColor" d="M223 27a54 54 0 0 1 0 60m8-3-8 4-1-9" />
    </>
  ),
};

type QuickControl = {
  key: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
};

type MetricDisplay = {
  key: string;
  label: string;
  unit: string;
  digits?: number;
};

const QUICK_CONTROLS: Record<ModuleKey, readonly QuickControl[]> = {
  linear_axis: [
    { key: "movingMassKg", label: "运动总质量", unit: "kg", min: 5, max: 500, step: 5 },
    { key: "maxSpeedMmS", label: "最大速度", unit: "mm/s", min: 50, max: 1500, step: 25 },
    { key: "leadMm", label: "丝杠导程", unit: "mm/rev", min: 2, max: 40, step: 1 },
    { key: "inclineDeg", label: "安装倾角", unit: "°", min: 0, max: 90, step: 5 },
  ],
  rotary_joint: [
    { key: "loadKg", label: "下游等效负载", unit: "kg", min: 1, max: 80, step: 1 },
    { key: "centerOfMassM", label: "质心半径", unit: "m", min: 0.05, max: 1.5, step: 0.05 },
    { key: "maxSpeedDegS", label: "最大角速度", unit: "°/s", min: 15, max: 360, step: 15 },
    { key: "gearRatio", label: "减速比", unit: "—", min: 10, max: 200, step: 5 },
  ],
  drive_wheel: [
    { key: "vehicleMassKg", label: "整车满载质量", unit: "kg", min: 20, max: 1500, step: 20 },
    { key: "maxSpeedMS", label: "最高车速", unit: "m/s", min: 0.2, max: 5, step: 0.1 },
    { key: "gradePercent", label: "最大坡度", unit: "%", min: 0, max: 30, step: 1 },
    { key: "gearRatio", label: "减速比", unit: "—", min: 5, max: 100, step: 5 },
  ],
};

const PRIMARY_METRICS: Record<ModuleKey, readonly MetricDisplay[]> = {
  linear_axis: [
    { key: "designForceN", label: "设计推力", unit: "N", digits: 1 },
    { key: "screwTorqueNm", label: "丝杠输入转矩", unit: "N·m", digits: 2 },
    { key: "screwSpeedRpm", label: "丝杠转速", unit: "rpm", digits: 0 },
    { key: "peakPowerW", label: "峰值功率", unit: "W", digits: 1 },
  ],
  rotary_joint: [
    { key: "outputTorqueNm", label: "关节输出转矩", unit: "N·m", digits: 1 },
    { key: "motorTorqueNm", label: "电机需求转矩", unit: "N·m", digits: 2 },
    { key: "motorSpeedRpm", label: "电机需求转速", unit: "rpm", digits: 0 },
    { key: "peakPowerW", label: "峰值功率", unit: "W", digits: 1 },
  ],
  drive_wheel: [
    { key: "designTractiveForceN", label: "设计牵引力", unit: "N", digits: 1 },
    { key: "motorTorqueNm", label: "电机需求转矩", unit: "N·m", digits: 2 },
    { key: "motorSpeedRpm", label: "电机需求转速", unit: "rpm", digits: 0 },
    { key: "peakPowerW", label: "峰值功率", unit: "W", digits: 1 },
  ],
};

function isSupportedModuleKey(key: string): key is ModuleKey {
  return key === "linear_axis" || key === "rotary_joint" || key === "drive_wheel";
}

function LiveCalculatorPanel({ moduleKey }: { moduleKey: ModuleKey }) {
  const defaults = useMemo(() => defaultConfiguration(moduleKey), [moduleKey]);
  const [config, setConfig] = useState<Record<string, number>>(() => ({ ...defaults }));

  const isDirty = useMemo(
    () => Object.keys(defaults).some((key) => config[key] !== defaults[key]),
    [config, defaults],
  );

  const calculation = useMemo<{ result?: CalculationResult; error?: string }>(() => {
    try {
      return { result: calculateModule(moduleKey, config) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "输入参数超出有效范围" };
    }
  }, [moduleKey, config]);

  const controls = QUICK_CONTROLS[moduleKey];
  const metrics = PRIMARY_METRICS[moduleKey];

  return (
    <div className="border-b bg-background/40 p-4 sm:p-5" aria-label="交互式实时试算">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="size-3.5 text-primary" />
          <span className="text-xs font-semibold text-foreground">实时试算面板</span>
          {calculation.result && <StatusBadge status={calculation.result.status} />}
        </div>
        <Button
          size="sm"
          type="button"
          variant="ghost"
          disabled={!isDirty}
          onClick={() => setConfig({ ...defaults })}
          className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
        >
          <RotateCcw className="size-3" />
          恢复默认
        </Button>
      </div>

      {/* Live primary KPI outputs */}
      {calculation.result ? (
        <dl className="mb-4 grid grid-cols-2 gap-2">
          {metrics.map((metric) => {
            const raw = calculation.result!.metrics[metric.key];
            const formatted = Number.isFinite(raw)
              ? raw.toLocaleString("zh-CN", { maximumFractionDigits: metric.digits ?? 2 })
              : "—";
            return (
              <div key={metric.key} className="rounded-lg border border-border/75 bg-card/90 px-3 py-2">
                <dt className="text-[10px] text-muted-foreground">{metric.label}</dt>
                <dd className="mono mt-1 flex items-baseline gap-1 text-sm font-semibold text-foreground">
                  <span>{formatted}</span>
                  <span className="text-[10px] font-normal text-primary">{metric.unit}</span>
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <p role="alert" className="mb-3 rounded-md border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
          {calculation.error}
        </p>
      )}

      {/* Interactive sliders */}
      <div className="space-y-3">
        {controls.map((ctrl) => {
          const val = config[ctrl.key] ?? defaults[ctrl.key] ?? ctrl.min;
          const modified = val !== defaults[ctrl.key];
          return (
            <div key={ctrl.key} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <label htmlFor={`calc-${moduleKey}-${ctrl.key}`} className={cn("font-medium", modified ? "text-primary" : "text-foreground/90")}>
                  {ctrl.label}
                </label>
                <span className="mono text-xs text-foreground">
                  {val} <span className="text-[10px] text-muted-foreground">{ctrl.unit === "—" ? "" : ctrl.unit}</span>
                </span>
              </div>
              <input
                id={`calc-${moduleKey}-${ctrl.key}`}
                type="range"
                min={ctrl.min}
                max={ctrl.max}
                step={ctrl.step}
                value={val}
                onChange={(event) => {
                  const nextVal = Number(event.currentTarget.value);
                  setConfig((prev) => ({ ...prev, [ctrl.key]: nextVal }));
                }}
                className="h-1.5 w-full cursor-pointer accent-primary"
              />
            </div>
          );
        })}
      </div>

      {/* Live engineering warnings */}
      {calculation.result && calculation.result.warnings.length > 0 && (
        <ul className="mt-3 space-y-1.5" aria-label="实时工程警告">
          {calculation.result.warnings.map((warning) => (
            <li
              key={warning.code}
              className={cn(
                "rounded-md border px-2.5 py-2 text-[11px] leading-4",
                warning.severity === "critical"
                  ? "border-red-400/35 bg-red-400/10 text-red-200"
                  : "border-amber-400/30 bg-amber-400/10 text-amber-200",
              )}
            >
              <div className="flex items-start gap-1.5 font-medium">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>{warning.message}</span>
              </div>
              <p className="mt-1 pl-5 text-[10px] opacity-85">{warning.requiredAction}</p>
            </li>
          ))}
        </ul>
      )}

      {/* Action CTA */}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button asChild size="sm" className="h-8 flex-1 gap-1.5 text-xs">
          <Link to="/">
            <FolderPlus className="size-3.5" />
            前往创建项目
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 text-xs">
          <Link to="/twin">
            <Blocks className="size-3.5 text-primary" />
            去造物台仿真
          </Link>
        </Button>
      </div>
    </div>
  );
}

export default function ModuleLibrary() {
  const modules = trpc.catalog.modules.useQuery();
  return (
    <ProductLayout>
      <div className="page-enter mx-auto max-w-[1440px] px-4 py-7 sm:px-6 lg:px-8">
        <PageHeader
          eyebrow="Module catalog"
          title="通用模块库"
          description="模块版本定义输入字段和一阶工程初算规则。你可以直接在下方拖动核心参数实时试算推力、转矩与功率，再前往项目实例化并冻结追溯。"
          actions={
            <Button asChild variant="outline" size="sm" className="h-9 gap-1.5 text-xs">
              <Link to="/twin?view=examples">
                浏览动态仿真算例
                <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          }
        />
        <div className="mb-6 grid gap-4 border-y py-4 sm:grid-cols-3">
          {[
            { n: "01", t: "即时试算", d: "直接在卡片上微调负载、速度与导程，实时观察指标与警告" },
            { n: "02", t: "组成实例化", d: "在 CNC、机械臂或移动平台项目中按需组合多个独立实例" },
            { n: "03", t: "版本冻结追溯", d: "输入参数、计算规则与官方部件修订共同冻结存档" },
          ].map((item) => (
            <div key={item.n} className="flex gap-3">
              <span className="mono text-xs font-semibold text-primary">{item.n}</span>
              <div>
                <div className="text-xs font-medium">{item.t}</div>
                <div className="mt-1 text-[11px] leading-5 text-muted-foreground">{item.d}</div>
              </div>
            </div>
          ))}
        </div>

        {modules.isLoading ? (
          <div className="grid gap-4 lg:grid-cols-3">
            {[1, 2, 3].map((item) => (
              <div key={item} className="h-96 animate-pulse rounded-xl bg-muted/40" />
            ))}
          </div>
        ) : modules.error ? (
          <div className="surface p-8 text-center text-destructive">{modules.error.message}</div>
        ) : (
          <div className="grid items-start gap-5 xl:grid-cols-3">
            {modules.data?.map((definition) => {
              const diagram = diagrams[definition.key as keyof typeof diagrams];
              const version = [...definition.versions].sort((a, b) => b.id - a.id)[0];
              const fields = version ? (version.inputSchema as { fields?: ModuleField[] }).fields ?? [] : [];
              return (
                <article key={definition.id} className="surface overflow-hidden">
                  <div className="border-b p-5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-medium text-muted-foreground">{definition.family}</div>
                      {version && <StatusBadge status={version.status} />}
                    </div>
                    {diagram && (
                      <div className="engineering-grid mt-3.5 rounded-lg border px-1 py-2">
                        <svg viewBox="0 0 260 114" aria-hidden="true" className="mx-auto h-24 w-full text-primary" fill="none" stroke="#bbc4d2" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round">
                          {diagram}
                        </svg>
                      </div>
                    )}
                    <h2 className="display-title mt-4 text-xl font-semibold">{definition.name}</h2>
                    <p className="mt-2 text-xs leading-6 text-muted-foreground">{definition.description}</p>
                  </div>

                  <div className="grid grid-cols-2 border-b text-center">
                    <div className="border-r p-2.5">
                      <div className="eyebrow">模块版本</div>
                      <div className="mono mt-1 text-xs">V{version?.version ?? "—"}</div>
                    </div>
                    <div className="p-2.5">
                      <div className="eyebrow">规则版本</div>
                      <div className="mono mt-1 text-xs">{version?.ruleVersion ?? "—"}</div>
                    </div>
                  </div>

                  {isSupportedModuleKey(definition.key) && <LiveCalculatorPanel moduleKey={definition.key} />}

                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3.5 text-xs font-medium hover:bg-accent/30">
                      <span>全部输入字段与单位（{fields.length} 项）</span>
                      <span className="mono text-[10px] text-muted-foreground group-open:hidden">展开 +</span>
                      <span className="mono hidden text-[10px] text-muted-foreground group-open:inline">收起 −</span>
                    </summary>
                    <div className="border-t">
                      {fields.map((field) => (
                        <div key={field.key} className="border-b px-5 py-3 last:border-0">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs">{field.label}</span>
                            <span className="mono text-[10px] text-primary">{field.unit}</span>
                          </div>
                          <div className="mono mt-1 text-[10px] text-muted-foreground">{field.key}</div>
                          <p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">{field.description}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                  <div className="flex gap-2 border-t bg-muted/20 px-5 py-3 text-[11px] leading-5 text-muted-foreground">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                    初算输出不自动等同于合格选型，警告与假设随每次计算保存。
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </ProductLayout>
  );
}
