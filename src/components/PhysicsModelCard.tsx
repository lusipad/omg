import { useMemo } from "react";
import { Calculator, Code, Download, Layers } from "lucide-react";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import { deriveAssemblyPhysicsModel } from "@contracts/physics-explainer";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { Button } from "@/components/ui/button";

export interface PhysicsModelCompilationSummary {
  readonly bodyCount: number;
  readonly jointCount: number;
  readonly actuatorCount: number;
  readonly equalityCount: number;
  readonly tendonCount: number;
  readonly totalMassKg: number;
  readonly contactCount?: number;
  readonly timestepS?: number;
}

export interface PhysicsModelCardProps {
  readonly workspace: TwinWorkspace;
  readonly assembly: MechanicalAssembly;
  readonly selectedNodeId?: string;
  readonly compact?: boolean;
  readonly hideSystemSummary?: boolean;
  readonly compilationStats?: PhysicsModelCompilationSummary;
  readonly warnings?: readonly string[];
  readonly onInspectXml?: () => void;
  readonly onExportXml?: () => void;
}

const STATUS_BADGE: Record<"pass" | "warn" | "info", { text: string; cls: string; dot: string }> = {
  pass: {
    text: "条件满足",
    cls: "border-emerald-500/40 bg-emerald-500/12 text-emerald-300",
    dot: "bg-emerald-400",
  },
  warn: {
    text: "待调整",
    cls: "border-amber-500/50 bg-amber-500/12 text-amber-300",
    dot: "bg-amber-400",
  },
  info: {
    text: "运动学",
    cls: "border-sky-500/40 bg-sky-500/12 text-sky-300",
    dot: "bg-sky-400",
  },
};

export default function PhysicsModelCard({
  workspace,
  assembly,
  selectedNodeId,
  compact = false,
  hideSystemSummary = false,
  compilationStats,
  warnings,
  onInspectXml,
  onExportXml,
}: PhysicsModelCardProps) {
  const model = useMemo(
    () => deriveAssemblyPhysicsModel(workspace, assembly, selectedNodeId),
    [workspace, assembly, selectedNodeId],
  );

  const showActions = Boolean(onInspectXml || onExportXml);
  const center = model.machinedMassKg ? model.comMm.map(v => Number(v.toFixed(4))) : model.comMm;

  return (
    <div className="space-y-3 text-xs">
      {/* Header + Mobility Badge */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-foreground">
          <Calculator className="size-3.5 text-primary" />
          数学物理模型与元数据
        </span>
        <span className="mono inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-background/70 px-2 py-0.5 text-[10.5px] text-muted-foreground">
          <Layers className="size-3 text-primary/80" />
          {model.baseMobility === "free" ? "6-DOF 自由浮基" : "0-DOF 固定基座"}
        </span>
      </div>

      {/* Compact MuJoCo Compilation Topology Summary */}
      {compilationStats && (
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-2">
          <div className="rounded-md border border-border/75 bg-background/60 px-2.5 py-2">
            <div className="text-[10.5px] text-muted-foreground">自由度 / 运动副</div>
            <div className="mono mt-0.5 text-xs font-semibold text-foreground">
              {model.netDof} DOF · {compilationStats.jointCount} 副
            </div>
            <div className="mono mt-0.5 text-[10px] text-muted-foreground">
              {compilationStats.bodyCount} 刚体
            </div>
          </div>

          <div className="rounded-md border border-border/75 bg-background/60 px-2.5 py-2">
            <div className="text-[10.5px] text-muted-foreground">执行器 / 接触点</div>
            <div className="mono mt-0.5 text-xs font-semibold text-sky-300">
              {compilationStats.actuatorCount} 驱动 · {compilationStats.contactCount ?? 0} 接触
            </div>
            <div className="mono mt-0.5 text-[10px] text-muted-foreground">
              {compilationStats.equalityCount > 0 ? `${compilationStats.equalityCount} 闭环` : "开链拓扑"}
              {compilationStats.tendonCount > 0 ? ` · ${compilationStats.tendonCount} 弹簧` : ""}
            </div>
          </div>

          <div className="rounded-md border border-border/75 bg-background/60 px-2.5 py-2">
            <div className="text-[10.5px] text-muted-foreground">整机质量 / 自重</div>
            <div className="mono mt-0.5 text-xs font-semibold text-foreground">
              {compilationStats.totalMassKg.toFixed(model.machinedMassKg ? 6 : 2)} kg
            </div>
            <div className="mono mt-0.5 text-[10px] text-muted-foreground">
              {(compilationStats.totalMassKg * 9.81).toFixed(1)} N (g=9.81)
            </div>
          </div>

          <div
            className="rounded-md border border-border/75 bg-background/60 px-2.5 py-2"
            title={`系统质心 r_COM = (${center.join(", ")}) mm`}
          >
            <div className="text-[10.5px] text-muted-foreground">质心偏距 / 步长</div>
            <div className="mono mt-0.5 text-xs font-semibold text-emerald-300">
              X {center[0]} mm
            </div>
            <div className="mono mt-0.5 text-[10px] text-muted-foreground">
              dt = {((compilationStats.timestepS ?? 0.002) * 1000).toFixed(1)} ms
            </div>
          </div>
        </div>
      )}

      {/* 3 Core System Invariants (default callers without compilationStats) */}
      {!hideSystemSummary && !compilationStats && (
        <div className="grid grid-cols-3 gap-1.5">
          <div className="rounded-md border border-border/75 bg-background/60 p-2.5">
            <div className="text-[11px] text-muted-foreground">自由度</div>
            <div className="mono mt-0.5 text-sm font-semibold text-foreground">{model.netDof} DOF</div>
            <div className="mono mt-0.5 text-[10.5px] text-muted-foreground">{model.bodyCount} 刚体</div>
          </div>
          <div className="rounded-md border border-border/75 bg-background/60 p-2.5">
            <div className="text-[11px] text-muted-foreground">总重</div>
            <div className="mono mt-0.5 text-sm font-semibold text-foreground">
              {model.totalMassKg.toFixed(model.machinedMassKg ? 6 : 2)} kg
            </div>
            <div className="mono mt-0.5 text-[10.5px] text-muted-foreground">{model.weightN.toFixed(1)} N</div>
          </div>
          <div
            className="rounded-md border border-border/75 bg-background/60 p-2.5"
            title={`系统质心 r_COM = (${center.join(", ")}) mm`}
          >
            <div className="text-[11px] text-muted-foreground">质心 X 偏距</div>
            <div className="mono mt-0.5 text-sm font-semibold text-emerald-300">{center[0]} mm</div>
            <div className="mono mt-0.5 text-[10.5px] text-muted-foreground">{model.actuatorCount} 驱动输入</div>
          </div>
        </div>
      )}

      {/* Export / Inspect Actions */}
      {showActions && (
        <div className="grid grid-cols-2 gap-1.5">
          {onInspectXml && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 px-2.5 text-xs"
              onClick={onInspectXml}
            >
              <Code className="size-3.5 text-primary" />
              查看 MJCF 源码
            </Button>
          )}
          {onExportXml && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 px-2.5 text-xs"
              onClick={onExportXml}
            >
              <Download className="size-3.5 text-sky-300" />
              导出 .xml 模型
            </Button>
          )}
        </div>
      )}

      {/* Compiler / Engine Warnings */}
      {warnings && warnings.length > 0 && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-200">
          {warnings.join(" ")}
        </div>
      )}

      {/* Selected Part Summary */}
      {model.selectedNodeMath && (
        <div
          className="space-y-1 rounded-md border border-primary/40 bg-primary/10 p-2.5 text-xs"
          title={`世界坐标 p = (${model.selectedNodeMath.worldPosMm.join(", ")}) mm`}
        >
          <div className="flex items-center justify-between gap-2 font-semibold text-foreground">
            <span className="truncate">选中：{model.selectedNodeMath.label}</span>
            <span className="mono shrink-0 text-[11px] text-primary">
              {model.selectedNodeMath.massKg} kg ({model.selectedNodeMath.massSharePct}%)
            </span>
          </div>
          <div className="text-[11px] text-muted-foreground">{model.selectedNodeMath.jointText}</div>
          {(model.selectedNodeMath.coupledText || model.selectedNodeMath.thrusterText) && (
            <div className="mono text-[11px] text-amber-300">
              {model.selectedNodeMath.thrusterText ?? model.selectedNodeMath.coupledText}
            </div>
          )}
        </div>
      )}

      {/* Domain Governing Equations & Plain-Language Verdict First */}
      <div className="space-y-2">
        {model.sections.map((sec) => {
          const badge = STATUS_BADGE[sec.status];
          return (
            <div key={sec.id} className="space-y-2 rounded-md border border-border/75 bg-background/55 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">{sec.title}</span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${badge.cls}`}
                >
                  <span className={`size-1.5 rounded-full ${badge.dot}`} />
                  {badge.text}
                </span>
              </div>

              <p className="text-[11.5px] leading-relaxed text-muted-foreground">{sec.explanation}</p>

              {sec.metrics.length > 0 && (
                <div className="grid grid-cols-2 gap-1.5">
                  {sec.metrics.map((m, idx) => {
                    const spanFull = sec.metrics.length % 2 === 1 && idx === sec.metrics.length - 1;
                    return (
                      <div
                        key={m.label}
                        className={`rounded border border-border/60 bg-background/75 px-2 py-1.5 ${spanFull ? "col-span-2" : ""}`}
                      >
                        <div className="text-[10.5px] leading-snug text-muted-foreground">{m.label}</div>
                        <div className="mono mt-0.5 break-words text-xs font-semibold leading-snug text-foreground">
                          {m.value}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <details className="rounded border border-border/60 bg-background/50 px-2.5 py-1.5 text-xs">
                <summary className="cursor-pointer select-none text-[11px] text-muted-foreground hover:text-foreground">
                  查看数学控制方程
                </summary>
                <p className="mono mt-1.5 break-words rounded bg-[#0c1016] px-2 py-1.5 text-[11px] text-sky-300">
                  {sec.equation}
                </p>
              </details>
            </div>
          );
        })}
      </div>

      {/* Universal SE(3) & Euler-Lagrange Equations */}
      {!compact && (
        <details className="rounded-md border border-border/70 bg-background/50 px-2.5 py-2 text-xs">
          <summary className="cursor-pointer select-none text-[11px] font-medium text-muted-foreground hover:text-foreground">
            查看通用刚体树与拉格朗日控制方程
          </summary>
          <div className="mt-2 space-y-1.5">
            <p className="mono break-all rounded bg-[#0c1016] p-1.5 text-[11px] text-sky-300">
              {model.kinematicsEquation}
            </p>
            <p className="mono break-all rounded bg-[#0c1016] p-1.5 text-[11px] text-emerald-300">
              {model.dynamicsEquation}
            </p>
          </div>
        </details>
      )}
    </div>
  );
}
