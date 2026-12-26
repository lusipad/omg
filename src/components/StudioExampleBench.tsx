import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  FolderInput,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { MotorAxisLocation, StudioExample, StudioTarget } from "@contracts/studio-navigation";
import { upsertLinearAssembly } from "@contracts/linear-assembly";
import { upsertFactoryLayout } from "@contracts/factory";
import { installMechanicalBundle, upsertMechanicalAssembly } from "@contracts/mechanical-assembly";
import { upsertTwinSystem } from "@contracts/system-twin";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { loadStudioExample, prepareStudioExampleJoin, type LoadedStudioExample, type StudioBenchKind } from "@/lib/studio-example-workspace";
import { prepareContourTrial } from "@/lib/cnc-contour-example";
import circularPocket from "../../public/assemblies/cnc-factory/circular-pocket.nc?raw";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const Wiring = lazy(() => import("./TwinSimulation"));
const Servo = lazy(() => import("./ServoAxisBench"));
const Linear = lazy(() => import("./LinearAssemblyBench"));
const Factory = lazy(() => import("./FactoryBench"));
const MechanismBench = lazy(() => import("./MechanicalAssemblyBench"));
const SystemBench = lazy(() => import("./SystemTwinBench"));
const Follower = lazy(() => import("./So101MotionBench"));
const Mill = lazy(() => import("./MiloWorkbench"));
const PlcopenCornerReplay = lazy(() => import("./PlcopenCornerReplay"));
type ProjectProps = {
  workspace: TwinWorkspace;
  initialStructureId?: string;
  initialMotorResourceId?: string;
  initialMotorAxisId?: string;
  initialContourId?: string;
  onApply: (next: TwinWorkspace, target: StudioTarget, focus?: MotorAxisLocation, contour?: string) => void;
};
type Confirmation = { project: TwinWorkspace; sample: TwinWorkspace; next: TwinWorkspace; description: string };
const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : "示例操作失败，请重试。");

const BENCH_SCOPE_META: Record<
  StudioBenchKind,
  {
    target: string;
    writeMode: string;
    unlockHint: string;
    readyHint: string;
    preserved: string;
  }
> = {
  wiring: {
    target: "24V 信号接线实例与连线",
    writeMode: "替换当前接线图，增量合并依赖设备包",
    unlockHint: "当前处于独立试跑沙盒，修改接线与输入不会改动本机工程。",
    readyHint: "试跑验证已就绪：可随时写入当前工程，原有伺服轴、装配与 BOM 资料保持不变。",
    preserved: "原有伺服轴、直线/机械装配、产线布局、Milo、SO-101 与 BOM 清单不受影响。",
  },
  servo: {
    target: "伺服单轴配置（驱动 / 电机 / 求解模型）",
    writeMode: "更新当前工程的伺服单轴配置，增量安装所选驱动与电机包",
    unlockHint: "修改伺服参数后，先点击“组轴并运行位置阶跃”确认响应，随后可写入当前工程。",
    readyHint: "试跑验证已就绪：可随时写入当前工程，持久化保存并继续深入标定。",
    preserved: "其余信号接线、装配清单、产线布局、机械臂与 CNC 程序保持原样。",
  },
  "linear-assembly": {
    target: "丝杠直线进给装配与关联 BOM 行",
    writeMode: "按装配 ID 新增或更新直线装配，增量合并物料与设备包",
    unlockHint: "未解锁原因：请先在下方完成一次直线装配试跑校验，确认无缺料或配置错误后即可写入。",
    readyHint: "试跑校验已通过：点击右侧“加入当前工程”即可将此直线装配与选料并入本机工程。",
    preserved: "本机工程中其他名称的装配、既有 BOM 笔记与其余求解模块均会完整保留。",
  },
  factory: {
    target: "工厂产线布局与标定设备资源",
    writeMode: "按布局 ID 新增或更新产线布局，增量合并设备与电机库",
    unlockHint: "未解锁原因：请先在下方运行一次产线/加工试跑，完成仿真校验后即可解锁写入。",
    readyHint: "产线试跑已就绪：点击右侧“加入当前工程”即可保留本次产线配置与标定电机库。",
    preserved: "本机工程中已有的其他产线、伺服轴配置与非冲突设备包均会完整保留。",
  },
  system: {
    target: "机电控闭环系统与关联设备包",
    writeMode: "按系统 ID 新增或更新闭环系统，增量合并关联物料与设备包",
    unlockHint: "未解锁原因：请先在下方完成一次机电控闭环仿真试跑，确认系统就绪后解锁写入。",
    readyHint: "闭环试跑已通过：点击右侧“加入当前工程”即可持久化保存并进入专业工作台。",
    preserved: "本机工程中其他闭环系统、既有装配及非冲突资料不受影响。",
  },
  mechanism: {
    target: "基本件三维机械装配与封装依赖",
    writeMode: "按装配 ID 新增或更新机械装配，增量安装所需机械基本件包",
    unlockHint: "未解锁原因：请先在下方完成一次三维机械装配求解试跑，确认关节与接口合法后解锁。",
    readyHint: "机械装配试跑已通过：点击右侧“加入当前工程”即可并入本机工程继续组装或封装。",
    preserved: "本机工程中其他机械装配、伺服、产线与 BOM 资料保持不变。",
  },
  so101: {
    target: "SO-101 机械臂 BOM 与示教路点",
    writeMode: "更新当前工程的 SO-101 装配清单与路点序列",
    unlockHint: "独立试跑沙盒：调整示教路点并观察轨迹，确认后可写入当前工程。",
    readyHint: "试跑验证已就绪：可随时写入当前工程，保留您在沙盒中编辑的示教路点。",
    preserved: "本机工程中的 Milo 数控、伺服轴、接线与产线等其他资产均保持不变。",
  },
  milo: {
    target: "Milo v1.5 采购清单、三轴装配与 G 代码程序",
    writeMode: "更新当前工程的 Milo 数控工作区状态",
    unlockHint: "独立试跑沙盒：可在下方验证 G 代码刀路与毛坯去料，确认后写入当前工程。",
    readyHint: "试跑验证已就绪：可随时写入当前工程，保留当前已装轴与程序内容。",
    preserved: "本机工程中的 SO-101 机械臂、伺服轴、接线与产线等其他资产均保持不变。",
  },
};

function ExampleLoadingSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite" className="min-w-0 space-y-3.5">
      <div className="surface flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-6 w-32 rounded-full" />
          <Skeleton className="h-3 w-4 rounded" />
          <Skeleton className="h-6 w-28 rounded-full opacity-70" />
        </div>
        <Skeleton className="h-8 w-32 rounded-md" />
      </div>
      <div className="surface space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-2">
            <Skeleton className="h-3 w-24 opacity-65" />
            <Skeleton className="h-5 w-48" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-8 w-20 rounded-md" />
            <Skeleton className="h-8 w-24 rounded-md" />
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(16rem,1fr)]">
          <Skeleton className="h-64 w-full rounded-lg opacity-80" />
          <div className="space-y-3">
            <Skeleton className="h-24 w-full rounded-lg opacity-75" />
            <Skeleton className="h-36 w-full rounded-lg opacity-60" />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

function ExampleSession({
  kind,
  download,
  workspace,
  initialStructureId,
  initialMotorResourceId,
  initialMotorAxisId,
  initialContourId,
  onApply,
}: ProjectProps & { kind: StudioBenchKind; download?: string }) {
  const initialProject = useRef(workspace);
  const contourFocus = useRef<string | undefined>(undefined);
  const trackContour = useCallback((id?: string) => {
    contourFocus.current = id;
  }, []);
  const motorFocus = useRef<MotorAxisLocation | undefined>(undefined);
  const trackMotor = useCallback((focus?: MotorAxisLocation) => {
    motorFocus.current = focus;
  }, []);
  const [loaded, setLoaded] = useState<(LoadedStudioExample & { note?: string }) | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [assemblyReady, setAssemblyReady] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    loadStudioExample(kind, controller.signal, download)
      .then((example) => {
        if (controller.signal.aborted) return;
        setLoaded(
          kind === "factory" && initialContourId
            ? { ...example, ...prepareContourTrial(initialProject.current, example.workspace, initialContourId, circularPocket) }
            : example,
        );
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause));
      });
    return () => controller.abort();
  }, [kind, download, initialContourId, attempt]);

  function edit(next: TwinWorkspace) {
    setLoaded((previous) => previous && { ...previous, workspace: next, note: undefined });
    setError("");
    setConfirmation(null);
  }
  function apply(next: TwinWorkspace, sample: TwinWorkspace) {
    if (kind === "factory") {
      const layout = sample.factories?.[0];
      if (!layout) throw new Error("请先载入工厂布局。");
      onApply(next, `factory:${layout.id}`, motorFocus.current, contourFocus.current);
      return;
    }
    if (kind === "system") {
      const sys = sample.systems?.[0];
      if (!sys) throw new Error("请先载入机电控闭环系统。");
      onApply(next, `system:${sys.id}`);
      return;
    }
    if (kind === "mechanism") {
      const mech = sample.mechanisms?.[0];
      if (!mech) throw new Error("请先载入基本件机械装配。");
      onApply(next, `mechanism:${mech.id}`);
      return;
    }
    if (kind !== "linear-assembly") {
      onApply(next, kind);
      return;
    }
    const assembly = sample.assemblies?.[0];
    if (!assembly) throw new Error("请先载入直线装配。");
    onApply(next, `assembly:${assembly.id}`);
  }
  function join() {
    if (!loaded) return;
    setError("");
    try {
      const change = prepareStudioExampleJoin(kind, workspace, loaded.workspace);
      if (change.replacement) setConfirmation({ project: workspace, sample: loaded.workspace, next: change.next, description: change.replacement });
      else apply(change.next, loaded.workspace);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }
  function confirm() {
    if (!confirmation) return;
    setConfirmation(null);
    if (confirmation.project !== workspace || confirmation.sample !== loaded?.workspace) {
      setError("工程或示例已修改，请重新核对要加入的配置。");
      return;
    }
    try {
      apply(confirmation.next, confirmation.sample);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  const scopeMeta = BENCH_SCOPE_META[kind];

  if (!loaded) {
    if (error) {
      return (
        <div className="surface space-y-4 border-destructive/35 bg-destructive/[0.06] p-5">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-destructive/35 bg-destructive/15 text-destructive">
              <AlertTriangle className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-foreground">示例载入失败</h3>
                <span className="mono rounded border border-destructive/30 bg-destructive/10 px-1.5 py-0.5 text-[10px] text-red-200">
                  资源读取阶段
                </span>
              </div>
              <p role="alert" className="break-words text-sm leading-6 text-red-200">
                {error}
              </p>
              <p className="text-xs leading-5 text-muted-foreground">
                独立试跑沙盒尚未写入任何数据，您当前的本机工程完全不受影响。请检查网络或示例资源后重试。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-destructive/20 pt-3">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setError("");
                setAttempt((n) => n + 1);
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重试载入示例
            </Button>
          </div>
        </div>
      );
    }
    return <ExampleLoadingSkeleton label="正在准备示例…" />;
  }

  const sample = loaded.workspace;
  const follower = sample.so101;
  const unapplied = (kind === "linear-assembly" || kind === "factory" || kind === "system" || kind === "mechanism") && !assemblyReady;

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 独立试跑 → 加入当前工程 引导条 */}
      <div
        aria-label="算例试跑与入库流程"
        className={cn(
          "surface flex flex-col gap-3 px-4 py-3 transition-colors sm:flex-row sm:items-center sm:justify-between",
          unapplied
            ? "border-amber-400/30 bg-amber-500/[0.045]"
            : "border-primary/35 bg-primary/[0.06]",
        )}
      >
        <div className="min-w-0 flex-1 space-y-2">
          {/* 两步进度胶囊 */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium",
                unapplied
                  ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
                  : "border-emerald-400/35 bg-emerald-500/15 text-emerald-200",
              )}
            >
              {unapplied ? (
                <span className="mono text-[10px]">①</span>
              ) : (
                <Check className="h-3 w-3 shrink-0" strokeWidth={2.4} />
              )}
              独立沙盒试跑
            </span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" aria-hidden="true" />
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium",
                unapplied
                  ? "border-border/80 bg-muted/50 text-muted-foreground"
                  : "border-primary/45 bg-primary/15 text-primary",
              )}
            >
              {unapplied ? <Lock className="h-3 w-3 shrink-0" /> : <Sparkles className="h-3 w-3 shrink-0" />}
              <span className="mono text-[10px]">②</span>
              写入当前工程
            </span>
            <span className="hidden h-3 w-px bg-border sm:inline-block" aria-hidden="true" />
            <span className="truncate text-[11px] text-muted-foreground">
              目标：{scopeMeta.target}
            </span>
          </div>

          {/* 明确状态 / 阻断原因说明（直出不折叠） */}
          <p className={cn("text-xs leading-5", unapplied ? "text-amber-100/90" : "text-muted-foreground")}>
            {kind === "servo"
              ? scopeMeta.unlockHint
              : unapplied
                ? scopeMeta.unlockHint
                : scopeMeta.readyHint}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="sm"
            onClick={join}
            disabled={unapplied}
            className={cn(
              "w-full sm:w-auto",
              !unapplied && "shadow-[0_0_0_1px_hsl(var(--primary)/0.45),0_6px_18px_hsl(var(--primary)/0.25)]",
            )}
          >
            <FolderInput className="h-4 w-4" />
            加入当前工程
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs leading-5 text-red-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <p className="min-w-0 flex-1 break-words whitespace-pre-line">{error}</p>
          <button
            type="button"
            onClick={() => setError("")}
            aria-label="关闭错误提示"
            className="rounded p-0.5 text-red-200/75 transition-colors hover:bg-destructive/20 hover:text-red-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <Suspense fallback={<ExampleLoadingSkeleton label="正在打开运行台…" />}>
        {kind === "wiring" && <Wiring workspace={sample} onChange={edit} />}
        {kind === "servo" && <Servo workspace={sample} onChange={edit} />}
        {kind === "linear-assembly" && (
          <Linear
            trial
            workspace={sample}
            assembly={sample.assemblies?.[0]}
            onTrialReady={setAssemblyReady}
            onSave={(assembly) => edit(upsertLinearAssembly(sample, assembly))}
          />
        )}
        {kind === "factory" && (
          <Factory
            trial
            workspace={sample}
            layout={sample.factories?.[0]}
            initialStructureId={initialStructureId}
            initialMotorResourceId={initialMotorResourceId}
            initialMotorAxisId={initialMotorAxisId}
            onMotorFocus={trackMotor}
            initialContourId={initialContourId}
            contourNote={loaded.note}
            onContourFocus={trackContour}
            onUpdateLibrary={edit}
            onTrialReady={setAssemblyReady}
            onSave={(layout, revised) => edit(upsertFactoryLayout(revised ?? sample, layout))}
          />
        )}
        {kind === "system" && (
          <SystemBench
            trial
            workspace={sample}
            system={sample.systems?.[0]}
            onTrialReady={setAssemblyReady}
            onSave={(sys, revised) => edit(upsertTwinSystem(revised ?? sample, sys))}
          />
        )}
        {kind === "mechanism" && (
          <MechanismBench
            trial
            workspace={sample}
            assembly={sample.mechanisms?.[0]}
            onTrialReady={setAssemblyReady}
            onInstallBundle={(bundle) => edit(installMechanicalBundle(sample, bundle))}
            onSave={(mech, revised) => edit(upsertMechanicalAssembly(revised ?? sample, mech))}
          />
        )}
        {kind === "so101" && follower && (
          <Follower
            waypoints={follower.waypoints}
            onChange={(waypoints) => edit({ ...sample, so101: { ...follower, waypoints } })}
          />
        )}
        {kind === "milo" && <Mill workspace={sample} initialPlan={loaded.plan} onChange={edit} />}
      </Suspense>

      <Dialog open={confirmation !== null} onOpenChange={(open) => { if (!open) setConfirmation(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" />
              写入影响范围核对
            </div>
            <DialogTitle>确认替换当前配置</DialogTitle>
            <DialogDescription className="break-words text-xs leading-5">
              以下变更仅作用于指定配置域，确认前可随时取消以保留原工程内容。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-border/80 bg-muted/30 p-3">
              <div className="eyebrow">写入目标与方式</div>
              <div className="mt-1.5 font-medium text-foreground">{scopeMeta.target}</div>
              <p className="mt-1 leading-5 text-muted-foreground">{scopeMeta.writeMode}</p>
            </div>

            <div className="rounded-lg border border-amber-400/35 bg-amber-500/[0.08] p-3">
              <div className="flex items-center gap-1.5 font-medium text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                本次将被覆盖的配置
              </div>
              <p className="mt-1.5 break-words leading-5 text-amber-100/90">{confirmation?.description}</p>
            </div>

            <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/[0.06] p-3">
              <div className="flex items-center gap-1.5 font-medium text-emerald-200">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                其余工程资产保持不变
              </div>
              <p className="mt-1.5 leading-5 text-muted-foreground">{scopeMeta.preserved}</p>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={() => setConfirmation(null)}>取消</Button>
            <Button onClick={confirm}>
              <FolderInput className="h-4 w-4" />
              确认替换并加入
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function StudioExampleBench({ example, ...project }: ProjectProps & { example: StudioExample }) {
  if (example.kind === "physics") return null;
  if (example.kind === "motion-replay") return <PlcopenCornerReplay />;
  return (
    <ExampleSession
      key={JSON.stringify([
        example.id,
        project.initialStructureId,
        project.initialMotorResourceId,
        project.initialMotorAxisId,
        project.initialContourId,
      ])}
      kind={example.kind}
      download={example.download}
      {...project}
    />
  );
}
