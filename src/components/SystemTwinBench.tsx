import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Activity, Cable, CheckCircle2, ChevronDown, Code, CopyPlus, Download, FolderInput, Layers, Pause, Play, RefreshCw, Save, ShieldAlert, SlidersHorizontal, Wrench } from "lucide-react";
import { Link } from "react-router";
import {
  deriveControllerCommissioningPack,
  formatCppCommissioningHeader,
  OMG_CYCLIC_BUS_HEADER_SOURCE,
} from "@contracts/cyclic-bus";
import { studioHref } from "@contracts/studio-navigation";
import { buildComposableFeedModuleTemplate, mapSystemTraceFrameToCommands } from "@contracts/articulated-kinematics";
import {
  effectiveModelBindings,
  evaluateBindingReadiness,
  fillPendingParameterValue,
  hasFeedRole,
  hasServoRole,
  resolveParameterChoice,
  type PendingParameterIssue,
} from "@contracts/device-model-binding";
import {
  applyFieldCalibrationRevision,
  compareRuntimeWithFieldTrace,
  evaluateSystemVerificationStatus,
  parseFieldTraceCsv,
  type FieldComparisonReport,
} from "@contracts/field-alignment";
import {
  appendSubsystemInstance,
  confirmSystemProvenance,
  evaluateSystemReadiness,
  packageAxisAsSubsystem,
  type RuntimeTrace,
  type TwinSystemAssembly,
  runtimeTraceToCsv,
} from "@contracts/system-twin";
import { draftSystemFromWorkspace } from "@contracts/system-draft";
import { packageKey } from "@contracts/twin-device";
import { installPackage, parseWorkspace, type TwinWorkspace } from "@contracts/twin-simulation";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { downloadBlob, downloadFile } from "@/lib/download";
import { exportSystemTwinArchive } from "@/lib/system-twin-export";
import { runSystemTwin } from "@/lib/system-twin-runtime";
import { nearestSample } from "@/lib/axis-response";
import "./AxisWorkbench.css";

const ArticulatedAssemblyViewport = lazy(() => import("./ArticulatedAssemblyViewport"));

type Props = {
  workspace: TwinWorkspace;
  system?: TwinSystemAssembly;
  trial?: boolean;
  onTrialReady?: (ready: boolean) => void;
  onSave: (system: TwinSystemAssembly, revisedWorkspace?: TwinWorkspace) => void;
};

const SAMPLE_LINUXCNC_INI = `[EMCMOT]
SERVO_PERIOD = 1000000

[TRAJ]
COORDINATES = XY

[JOINT_0]
ENCODER_SCALE = 10000
MIN_LIMIT = -5.0
MAX_LIMIT = 18.0
MAX_VELOCITY = 80.0

[JOINT_1]
ENCODER_SCALE = -10000
MIN_LIMIT = -18.0
MAX_LIMIT = 5.0
MAX_VELOCITY = 80.0
`;

const SAMPLE_LINUXCNC_HAL = `loadrt debounce cfg=2
setp debounce.0.delay 10
net plus-home-joint-0 hm2_7i95.0.inmux.00.input-02-not => joint.0.pos-lim-sw-in joint.0.home-sw-in
net neg-limit-joint-1 hm2_7i95.0.inmux.00.input-05-not => joint.1.neg-lim-sw-in
`;

type InspectorTab = "axes" | "wiring" | "calibration" | "events";

function provenanceBadge(p: string): { label: string; cls: string } {
  switch (p) {
    case "confirmed":
      return { label: "已核实", cls: "bg-emerald-500/15 text-emerald-300" };
    case "inferred":
      return { label: "自动推断", cls: "bg-sky-500/15 text-sky-300" };
    case "assumed":
      return { label: "人工设定", cls: "bg-indigo-500/15 text-indigo-300" };
    default:
      return { label: "待确认", cls: "bg-amber-500/15 text-amber-200" };
  }
}

function tryInitialDraft(workspace: TwinWorkspace): TwinSystemAssembly | null {
  try {
    return draftSystemFromWorkspace(workspace, { defaultTriggerPositionMm: 16 });
  } catch {
    return null;
  }
}

function summarizeSystemDraft(sys: TwinSystemAssembly): string {
  const axes = sys.axes
    .map((a) => {
      const ctrl = sys.controllers.find((c) => c.axisId === a.id);
      return `${a.name} ${ctrl?.targetMm ?? 0}mm @ ${ctrl?.cruiseVelocityMmS ?? 0}mm/s`;
    })
    .join(" · ");
  const lim = sys.sensors[0]?.triggerPositionMm;
  const diFilter = sys.diChannels[0]?.filterMs;
  return [axes, lim !== undefined ? `限位 ${lim}mm` : null, diFilter !== undefined ? `滤波 ${diFilter}ms` : null].filter(Boolean).join(" · ");
}

export default function SystemTwinBench({ workspace, system, trial = false, onTrialReady, onSave }: Props) {
  const [draft, setDraft] = useState<TwinSystemAssembly | null>(() => system ?? tryInitialDraft(workspace));
  const [iniText, setIniText] = useState("");
  const [halText, setHalText] = useState("");
  const [showLinuxCnc, setShowLinuxCnc] = useState(false);
  const [running, setRunning] = useState(false);
  const [loadingStarter, setLoadingStarter] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [trace, setTrace] = useState<RuntimeTrace | null>(null);
  const [traceMeta, setTraceMeta] = useState<{ signature: string; summary: string } | null>(null);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selectedAxisIndex, setSelectedAxisIndex] = useState(0);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("axes");
  const [serialNumber, setSerialNumber] = useState(() => system?.assetBindings?.[0]?.serialNumber ?? "SN-AXIS-001");
  const [calVersion, setCalVersion] = useState("cal-v1");
  const [fieldCsvText, setFieldCsvText] = useState("");
  const [reverifyCsvText, setReverifyCsvText] = useState("");
  const [primaryComparison, setPrimaryComparison] = useState<FieldComparisonReport | null>(null);
  const [reverifyComparison, setReverifyComparison] = useState<FieldComparisonReport | null>(null);
  const [calMassInput, setCalMassInput] = useState("");
  const [pendingInputs, setPendingInputs] = useState<Record<string, string>>({});
  const runAbort = useRef<AbortController | null>(null);
  const autoRanId = useRef<string | null>(null);
  const inspectorRef = useRef<HTMLElement | null>(null);
  const runRef = useRef<HTMLElement | null>(null);
  const plotRef = useRef<HTMLElement | null>(null);

  const drives = useMemo(() => workspace.packages.filter((p) => hasServoRole(p, "drive")), [workspace.packages]);
  const motors = useMemo(() => workspace.packages.filter((p) => hasServoRole(p, "motor")), [workspace.packages]);
  const screws = useMemo(() => workspace.packages.filter((p) => hasFeedRole(p, "screw")), [workspace.packages]);
  const tables = useMemo(() => workspace.packages.filter((p) => hasFeedRole(p, "table")), [workspace.packages]);

  const readiness = useMemo(
    () => (draft ? evaluateSystemReadiness(workspace, draft) : null),
    [workspace, draft],
  );

  const commissioningPack = useMemo(
    () => (readiness?.resolved ? deriveControllerCommissioningPack(workspace, readiness.resolved) : null),
    [workspace, readiness?.resolved],
  );

  const devicePendingItems = useMemo(() => {
    if (!draft) return [];
    const referencedKeys = Array.from(
      new Set([
        ...draft.axes.flatMap((a) => [a.driveKey, a.motorKey, a.screwKey, a.tableKey]),
        ...draft.sensors.map((s) => s.packageKey).filter((k): k is string => Boolean(k)),
        ...draft.diChannels.map((d) => d.packageKey).filter((k): k is string => Boolean(k)),
      ]),
    );
    const seen = new Set<string>();
    const items: Array<{
      itemId: string;
      pkgKey: string;
      pkgLabel: string;
      key: string;
      sourceKey: string;
      label: string;
      unit: string;
      reason: string;
      valueType: "number" | "boolean";
      candidates: PendingParameterIssue["candidates"];
    }> = [];

    for (const refKey of referencedKeys) {
      const pkg = workspace.packages.find((p) => packageKey(p) === refKey);
      if (!pkg) continue;
      for (const binding of effectiveModelBindings(pkg)) {
        const res = evaluateBindingReadiness(pkg, binding.id);
        for (const pend of res.pendingParameters) {
          if (
            binding.modelRef.id === "GouyuanSignal.PositionLimitSwitch"
            && pend.key === "triggerPositionMm"
            && draft.sensors.some((s) => s.packageKey === refKey && s.triggerPositionMm !== undefined)
          ) {
            continue;
          }
          const itemId = `${refKey}::${pend.sourceKey}`;
          if (seen.has(itemId)) continue;
          seen.add(itemId);
          const spec = res.model?.parameters.find((p) => p.key === pend.key);
          items.push({
            itemId,
            pkgKey: refKey,
            pkgLabel: `${pkg.manufacturer} ${pkg.model}`,
            key: pend.key,
            sourceKey: pend.sourceKey,
            label: pend.label,
            unit: pend.modelUnit,
            reason: pend.reason,
            valueType: spec?.valueType ?? "number",
            candidates: pend.candidates,
          });
        }
        for (const miss of res.missingParameters) {
          const itemId = `${refKey}::${miss.key}`;
          if (seen.has(itemId)) continue;
          seen.add(itemId);
          const spec = res.model?.parameters.find((p) => p.key === miss.key);
          items.push({
            itemId,
            pkgKey: refKey,
            pkgLabel: `${pkg.manufacturer} ${pkg.model}`,
            key: miss.key,
            sourceKey: miss.key,
            label: miss.label,
            unit: miss.unit,
            reason: miss.reason,
            valueType: spec?.valueType ?? "number",
            candidates: [],
          });
        }
      }
    }
    return items;
  }, [draft, workspace.packages]);

  function applyPendingParameter(item: (typeof devicePendingItems)[number]) {
    if (!draft) return;
    setError("");
    const raw = (pendingInputs[item.itemId] ?? "").trim();
    if (!raw) {
      setError(`请先填写「${item.label}」的数值。`);
      return;
    }
    try {
      let parsedValue: number | boolean;
      if (item.valueType === "boolean") {
        const lowered = raw.toLowerCase();
        if (["true", "1", "yes", "是", "nc", "常闭"].includes(lowered)) parsedValue = true;
        else if (["false", "0", "no", "否", "常开"].includes(lowered)) parsedValue = false;
        else throw new Error(`“${item.label}”需输入布尔值（true/false 或 1/0）。`);
      } else {
        const num = Number(raw);
        if (!Number.isFinite(num)) throw new Error(`“${item.label}”请输入有效数字（支持科学计数法，如 2.6e-5）。`);
        parsedValue = num;
      }
      const pkg = workspace.packages.find((p) => packageKey(p) === item.pkgKey);
      if (!pkg) throw new Error(`找不到设备包：${item.pkgKey}`);
      const updatedPkg = fillPendingParameterValue(
        pkg,
        item.sourceKey,
        parsedValue,
        item.unit,
        "assumed",
        "闭环工作台人工补全照片/资料未列参数",
      );
      const nextWorkspace = parseWorkspace({
        ...workspace,
        packages: workspace.packages.map((p) => (packageKey(p) === item.pkgKey ? updatedPkg : p)),
      });
      autoRanId.current = null;
      clearResponse();
      onSave(draft, nextWorkspace);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "补全待确认参数失败。");
    }
  }

  function choosePendingCandidate(item: (typeof devicePendingItems)[number], candidateIndex: number) {
    if (!draft) return;
    setError("");
    try {
      const pkg = workspace.packages.find((p) => packageKey(p) === item.pkgKey);
      if (!pkg) throw new Error(`找不到设备包：${item.pkgKey}`);
      const updatedPkg = resolveParameterChoice(pkg, item.sourceKey, candidateIndex);
      const nextWorkspace = parseWorkspace({
        ...workspace,
        packages: workspace.packages.map((p) => (packageKey(p) === item.pkgKey ? updatedPkg : p)),
      });
      autoRanId.current = null;
      clearResponse();
      onSave(draft, nextWorkspace);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "应用选件候选失败。");
    }
  }

  useEffect(() => () => { runAbort.current?.abort(); }, [draft, workspace]);

  const unapplied = trial && JSON.stringify(draft) !== JSON.stringify(system);
  useLayoutEffect(() => {
    onTrialReady?.(Boolean(readiness?.ready && !unapplied && !running));
  }, [onTrialReady, readiness?.ready, unapplied, running]);

  const draftSignature = useMemo(() => (draft ? JSON.stringify(draft) : ""), [draft]);
  const isTraceStale = Boolean(trace && traceMeta && traceMeta.signature !== draftSignature);

  useEffect(() => {
    if (!draft || !readiness?.ready || autoRanId.current === draft.id) return;
    const controller = new AbortController();
    const runSig = JSON.stringify(draft);
    const runSummary = summarizeSystemDraft(draft);
    void runSystemTwin(workspace, draft, controller.signal).then((nextTrace) => {
      if (!controller.signal.aborted) {
        autoRanId.current = draft.id;
        setTrace(nextTrace);
        setTraceMeta({ signature: runSig, summary: runSummary });
        setFrameIndex(nextTrace.frames.length - 1);
      }
    }).catch((cause) => {
      if (!controller.signal.aborted && (cause as { name?: string })?.name !== "AbortError") {
        setError(cause instanceof Error ? cause.message : "机电控闭环初始化仿真失败。");
      }
    });
    return () => controller.abort();
  }, [draft, readiness?.ready, workspace]);

  useEffect(() => {
    if (!playing || !trace || trace.frames.length < 2) return;
    const timer = window.setInterval(() => {
      setFrameIndex((prev) => {
        if (prev + 5 >= trace.frames.length - 1) {
          setPlaying(false);
          return trace.frames.length - 1;
        }
        return prev + 5;
      });
    }, 30);
    return () => window.clearInterval(timer);
  }, [playing, trace]);

  function clearResponse() {
    setPlaying(false);
    setTrace(null);
    setTraceMeta(null);
    setPrimaryComparison(null);
    setReverifyComparison(null);
  }

  function markTraceStale() {
    setPlaying(false);
    setPrimaryComparison(null);
    setReverifyComparison(null);
  }

  function regenerateDraft(useLinuxCnc: boolean) {
    setError("");
    try {
      const generated = draftSystemFromWorkspace(workspace, {
        id: draft?.id,
        name: draft?.name || "机电控闭环系统",
        ...(useLinuxCnc ? { iniText, halText } : { defaultTriggerPositionMm: 16 }),
      });
      setDraft(generated);
      clearResponse();
      setFrameIndex(0);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法从当前工程设备生成系统草案。");
    }
  }

  async function runSimulation() {
    if (!draft) return;
    setError("");
    setPlaying(false);
    runAbort.current?.abort();
    const controller = new AbortController();
    runAbort.current = controller;
    setRunning(true);
    const runSig = JSON.stringify(draft);
    const runSummary = summarizeSystemDraft(draft);
    try {
      const nextTrace = await runSystemTwin(workspace, draft, controller.signal);
      if (controller.signal.aborted) return;
      setTrace(nextTrace);
      setTraceMeta({ signature: runSig, summary: runSummary });
      setFrameIndex(nextTrace.frames.length - 1);
    } catch (cause) {
      if ((cause as { name?: string })?.name !== "AbortError") {
        setError(cause instanceof Error ? cause.message : "机电控闭环仿真失败。");
      }
    } finally {
      if (runAbort.current === controller) setRunning(false);
    }
  }

  async function exportModelicaBundle() {
    if (!draft) return;
    setError("");
    setExporting(true);
    try {
      const blob = await exportSystemTwinArchive(workspace, draft);
      downloadFile(blob, `${draft.id}-modelica-verify.zip`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "导出 Modelica 校核包失败。");
    } finally {
      setExporting(false);
    }
  }

  function addReusedAxis() {
    if (!draft || !draft.axes.length) return;
    setError("");
    try {
      const sourceAxis = draft.axes[0];
      const tpl = packageAxisAsSubsystem(draft, sourceAxis.id);
      const nextIdx = draft.axes.length + 1;
      const newAxisId = `axis-sub-${nextIdx}`;
      const direction: [number, number, number] = nextIdx === 2 ? [0, 1, 0] : [0, 0, 1];
      const next = appendSubsystemInstance(draft, tpl, {
        axisId: newAxisId,
        axisName: `${nextIdx === 2 ? "Y" : `A${nextIdx}`} 轴（复用子系统）`,
        direction,
        originMm: [0, (nextIdx - 1) * 60, 0],
      });
      setDraft(next);
      clearResponse();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "复用单轴子系统失败。");
    }
  }

  async function loadStarterKit() {
    setError("");
    setLoadingStarter(true);
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}assemblies/closed-loop-axis/project.twin.json`);
      if (!response.ok) throw new Error(`读取标准闭环工程模板失败（HTTP ${response.status}）。`);
      const starterWs = parseWorkspace(await response.json());
      const starterSys = starterWs.systems?.[0];
      if (!starterSys) throw new Error("标准模板缺少闭环系统定义。");
      const mergedWs = starterWs.packages.reduce(installPackage, workspace);
      setDraft(starterSys);
      clearResponse();
      onSave(starterSys, mergedWs);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "载入跨品牌标准闭环模板失败。");
    } finally {
      setLoadingStarter(false);
    }
  }

  const feedVisual = useMemo(
    () => (draft ? buildComposableFeedModuleTemplate(draft, workspace) : null),
    [draft, workspace],
  );

  if (!draft) {
    return (
      <section className="surface grid min-w-0 overflow-hidden md:grid-cols-[1.4fr_1fr]" aria-label="机电控闭环系统装配">
        <div className="min-w-0 space-y-5 p-5 md:p-8">
          <div className="space-y-2">
            <h2 className="text-xl font-semibold">搭建机电控闭环系统</h2>
            <p className="max-w-lg text-sm leading-6 text-muted-foreground">
              需要驱动器、电机、丝杠和工作台。补齐器件后可接入限位开关与数字量输入模块，观察限位触发后的制动距离。
            </p>
          </div>
          <div className="space-y-2">
            <h3 className="text-[13px] font-medium">从标准套件开始</h3>
            <p className="text-xs leading-5 text-muted-foreground">将台达伺服、THK 丝杠和汇川 GL10 等设备及闭环系统写入当前工程。</p>
            <Button className="h-10" disabled={loadingStarter} onClick={() => void loadStarterKit()}>
              <Play />{loadingStarter ? "正在载入跨品牌套件…" : "载入跨品牌标准套件"}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Button size="sm" variant="outline" onClick={() => regenerateDraft(false)}><RefreshCw />从当前工程资源生成草案</Button>
            <Button size="sm" variant="ghost" asChild>
              <Link to={studioHref({ view: "resources" })}><FolderInput />导入设备与资料</Link>
            </Button>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <img src={`${import.meta.env.BASE_URL}studio/pmsm.webp`} className="hidden h-full w-full object-cover [mask-image:linear-gradient(90deg,transparent,black_35%)] md:block" alt="" />
      </section>
    );
  }

  const activeFrame = trace?.frames[Math.min(frameIndex, trace.frames.length - 1)];
  const inspectAxis = trace?.axisSummaries[Math.min(selectedAxisIndex, trace.axisSummaries.length - 1)];
  const stopTime = inspectAxis?.stopTriggeredAtMs;
  const inspectAxisLive = inspectAxis ? activeFrame?.axes[inspectAxis.axisId] : undefined;
  const drivenFeedCommands =
    feedVisual && activeFrame
      ? mapSystemTraceFrameToCommands(feedVisual.assembly, activeFrame, feedVisual.workspace)
      : undefined;
  const verificationStatus = evaluateSystemVerificationStatus(primaryComparison, reverifyComparison);
  const missingSensorTriggers = draft.sensors.filter((s) => s.triggerPositionMm === undefined);
  const hasBlockingPending = Boolean(
    readiness && (
      readiness.pendingItems.length > 0 ||
      readiness.blockingErrors.length > 0 ||
      devicePendingItems.length > 0 ||
      missingSensorTriggers.length > 0
    ),
  );

  function openInspector(tab: InspectorTab) {
    setInspectorTab(tab);
    inspectorRef.current?.focus({ preventScroll: true });
    inspectorRef.current?.scrollIntoView({ block: "start" });
  }

  function seekTime(timeMs: number) {
    if (!trace) return;
    setPlaying(false);
    setFrameIndex(nearestSample(trace.frames, timeMs));
  }

  function runFieldCompare(role: "primary_calibration" | "independent_reverify") {
    if (!trace || !inspectAxis) return;
    setError("");
    try {
      const csvRaw = role === "primary_calibration" ? fieldCsvText : reverifyCsvText;
      const dataset = parseFieldTraceCsv(
        csvRaw,
        { timeColumn: "timeMs", timeUnit: "ms", positionColumn: "positionMm", positionUnit: "mm", velocityColumn: "velocityMmS", velocityUnit: "mm/s", limitSignalColumn: "limitTriggered" },
        {
          id: role,
          label: role === "primary_calibration" ? "主标定实测录波" : "独立复验录波",
          axisId: inspectAxis.axisId,
          profileRole: role,
        },
      );
      const report = compareRuntimeWithFieldTrace(trace, dataset);
      if (role === "primary_calibration") setPrimaryComparison(report);
      else setReverifyComparison(report);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "实测录波对标解析失败。");
    }
  }

  function applyMeasuredRevision() {
    if (!draft || !inspectAxis) return;
    setError("");
    try {
      const measuredMass = calMassInput.trim() ? Number(calMassInput) : undefined;
      const updated = applyFieldCalibrationRevision(workspace, draft, {
        axisId: inspectAxis.axisId,
        serialNumber: serialNumber.trim() || "SN-AXIS-001",
        calibrationVersion: calVersion.trim() || "cal-v1",
        ...(measuredMass !== undefined && { measuredTableMassKg: measuredMass }),
        note: "来自实机示波器录波对标标定",
      });
      setDraft(updated.system);
      onSave(updated.system, updated.workspace);
      clearResponse();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "写入实测标定修订失败。");
    }
  }

  return (
    <div className="axis-system space-y-3.5">
      <section ref={runRef} tabIndex={-1} className="surface scroll-mt-28 space-y-3 p-3.5 focus:outline-none sm:p-4" aria-label="机电控系统配置">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5 xl:flex-1">
            <label className="flex min-w-0 max-w-sm basis-full items-center gap-2 sm:min-w-60 sm:flex-1">
              <span className="shrink-0 text-xs font-medium text-muted-foreground">系统</span>
              <Input
                aria-label="系统名称"
                className="h-8 text-sm font-medium"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            {readiness && (
              <span
                role={readiness.ready ? "status" : "alert"}
                className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] font-medium ${
                  readiness.ready
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-200"
                }`}
              >
                {readiness.ready ? <CheckCircle2 className="size-3.5" /> : <ShieldAlert className="size-3.5" />}
                {readiness.ready
                  ? `就绪 · 已核实 ${readiness.confirmedItems.length} 项${readiness.inferredItems.length ? ` · 自动推断 ${readiness.inferredItems.length} 项` : ""}`
                  : `待补全 ${readiness.pendingItems.length + readiness.blockingErrors.length} 项参数`}
              </span>
            )}
            {trace && (
              <span className={`rounded px-2 py-1 text-[11px] font-medium ${verificationStatus.passed ? "bg-emerald-500/15 text-emerald-300" : "bg-muted text-muted-foreground"}`}>
                {verificationStatus.label}
              </span>
            )}
            {readiness && (readiness.inferredItems.length > 0 || readiness.pendingItems.length > 0) && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs text-primary"
                onClick={() => {
                  setError("");
                  try {
                    setDraft(confirmSystemProvenance(draft));
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : "部分待确认项尚缺少必填参数。");
                  }
                }}
              >
                全部确认就绪项
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => openInspector("axes")}><SlidersHorizontal />调整参数</Button>
            <Button size="sm" disabled={running || !readiness?.ready} onClick={() => void runSimulation()}>
              <Play className="size-3.5" />{running ? "正在求解…" : trace ? "重新求解闭环" : "运行闭环仿真"}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onSave(draft)}>
              <Save className="size-3.5" />{trial ? "更新试用修改" : "保存系统"}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="gap-1">
                  <Wrench className="size-3.5" />工程工具<ChevronDown className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>建模与导出操作</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => regenerateDraft(false)}>
                  <RefreshCw />从 BOM 重新生成草案
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setShowLinuxCnc((v) => !v)}>
                  <Wrench />{showLinuxCnc ? "收起 LinuxCNC 导入框" : "导入 LinuxCNC .ini/.hal"}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={addReusedAxis}>
                  <CopyPlus />复用单轴扩展多轴
                </DropdownMenuItem>
                {commissioningPack && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() =>
                        downloadBlob(
                          formatCppCommissioningHeader(commissioningPack),
                          `${draft.id}_axes_config.hpp`,
                          "text/x-c++hdr;charset=utf-8",
                        )
                      }
                    >
                      <Code />导出 C++ 轴参配置头文件 (.hpp)
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        downloadBlob(
                          OMG_CYCLIC_BUS_HEADER_SOURCE,
                          "omg_cyclic_bus.h",
                          "text/x-chdr;charset=utf-8",
                        )
                      }
                    >
                      <Download />下载 CiA 402 总线契约 (omg_cyclic_bus.h)
                    </DropdownMenuItem>
                  </>
                )}
                {trace && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={exporting} onSelect={() => void exportModelicaBundle()}>
                      <Download />{exporting ? "打包 Modelica 校核包中…" : "导出 Modelica 校核包 (ZIP)"}
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => downloadBlob(runtimeTraceToCsv(trace), `${trace.systemId}-trace.csv`, "text/csv;charset=utf-8")}>
                      <Download />导出闭环轨迹 Trace CSV
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {isTraceStale && traceMeta && (
          <div role="status" className="axis-banner" data-tone="stale">
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium">闭环参数或接线已改动，当前曲线与三维回放仍为上次求解结果，待重新求解。</p>
              <p className="text-[11px] text-amber-100/85">
                上次：{traceMeta.summary} → 本次待跑：{summarizeSystemDraft(draft)}
              </p>
            </div>
            <Button size="sm" className="h-8 shrink-0 text-xs" disabled={running || !readiness?.ready} onClick={() => void runSimulation()}>
              <Play className="size-3.5" />按当前配置重跑闭环
            </Button>
          </div>
        )}

        {unapplied && <p role="status" className="text-xs leading-5 text-amber-200">
          {trace ? (isTraceStale ? "配置已修改，请先重新求解并更新试用修改。" : "配置已修改。") : "配置已修改，待重新求解。"}点击「更新试用修改」后才能加入当前工程。
        </p>}
        {!unapplied && !trace && readiness?.ready && !running && !error && <p role="status" className="text-xs text-muted-foreground">配置可用，等待求解结果。</p>}

        {showLinuxCnc && (
          <div className="space-y-3 rounded-md border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                粘贴真实 CNC 的 `.ini`（读取 SERVO_PERIOD、ENCODER_SCALE 极性、限位与速度）及 `.hal`（解析 debounce 滤波、`-not` 取反及 1→N 扇出接线）。
              </p>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setIniText(SAMPLE_LINUXCNC_INI);
                  setHalText(SAMPLE_LINUXCNC_HAL);
                }}
              >
                填入双轴龙门+反相+去抖示例
              </Button>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <label>
                <span className="field-label">.ini 配置文本</span>
                <Textarea className="mono h-32 text-xs" value={iniText} onChange={(e) => setIniText(e.target.value)} />
              </label>
              <label>
                <span className="field-label">.hal 接线文本</span>
                <Textarea className="mono h-32 text-xs" value={halText} onChange={(e) => setHalText(e.target.value)} />
              </label>
            </div>
            <Button size="sm" onClick={() => { regenerateDraft(true); setShowLinuxCnc(false); }}>
              解析并生成系统草案
            </Button>
          </div>
        )}

        {hasBlockingPending && readiness && (
          <div role="alert" className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
            <p className="font-medium text-amber-200">
              请补齐以下器件参数后再运行闭环仿真。
            </p>
            {[...readiness.pendingItems, ...readiness.blockingErrors].length > 0 && (
              <ul className="list-disc space-y-0.5 pl-5 text-amber-100/90">
                {[...readiness.pendingItems, ...readiness.blockingErrors].map((msg, idx) => (
                  <li key={idx}>{msg}</li>
                ))}
              </ul>
            )}
            {devicePendingItems.map((item) => (
              <div
                key={item.itemId}
                className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background/90 p-2 text-foreground"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {item.pkgLabel} · {item.label}
                    <span className="ml-1.5 text-[11px] text-muted-foreground">（单位：{item.unit}）</span>
                  </p>
                  <p className="text-[11px] text-muted-foreground">{item.reason}</p>
                </div>
                {item.candidates.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {item.candidates.map((cand, cIdx) => (
                      <Button
                        key={`${item.itemId}-cand-${cIdx}`}
                        size="sm"
                        variant="outline"
                        onClick={() => choosePendingCandidate(item, cIdx)}
                      >
                        采用「{cand.option}」({String(cand.value)} {cand.unit ?? item.unit})
                      </Button>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Input
                      type="text"
                      inputMode="decimal"
                      aria-label={`补全 ${item.pkgLabel} ${item.label}`}
                      placeholder={
                        item.key === "rotorInertiaKgM2"
                          ? "例如 0.000026 或 2.6e-5"
                          : `输入数值 (${item.unit})`
                      }
                      className="h-8 w-44 text-xs"
                      value={pendingInputs[item.itemId] ?? ""}
                      onChange={(e) =>
                        setPendingInputs((prev) => ({ ...prev, [item.itemId]: e.target.value }))
                      }
                    />
                    <Button size="sm" onClick={() => applyPendingParameter(item)}>
                      确认补全并解锁
                    </Button>
                  </div>
                )}
              </div>
            ))}
            {missingSensorTriggers.map((s) => (
              <div
                key={`missing-trig-${s.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background/90 p-2 text-foreground"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{s.name} · 安装触发坐标（单位：mm）</p>
                  <p className="text-[11px] text-muted-foreground">
                    {s.note || "草图/设备包未标注限位开关触发坐标（mm），填写后即可参与限位截断仿真。"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Input
                    type="text"
                    inputMode="decimal"
                    aria-label={`补全限位 ${s.name} 触发坐标`}
                    placeholder="例如 115"
                    className="h-8 w-44 text-xs"
                    value={pendingInputs[`sensor::${s.id}`] ?? ""}
                    onChange={(e) =>
                      setPendingInputs((prev) => ({ ...prev, [`sensor::${s.id}`]: e.target.value }))
                    }
                  />
                  <Button
                    size="sm"
                    onClick={() => {
                      const raw = pendingInputs[`sensor::${s.id}`]?.trim();
                      const num = Number(raw);
                      if (!raw || !Number.isFinite(num)) {
                        setError(`限位「${s.name}」的触发坐标请输入有效数字（mm）。`);
                        return;
                      }
                      setError("");
                      setDraft({
                        ...draft,
                        sensors: draft.sensors.map((item) =>
                          item.id === s.id ? { ...item, triggerPositionMm: num, provenance: "confirmed" } : item,
                        ),
                      });
                      autoRanId.current = null;
                      clearResponse();
                    }}
                  >
                    设置坐标并确认
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </section>

      {/* Stage First: Closed-Loop RuntimeTrace & Coupled 3D Screw Twin */}
      {trace && activeFrame && (
        <section ref={plotRef} tabIndex={-1} className="surface axis-readout scroll-mt-28 space-y-3.5 focus:outline-none" aria-label="RuntimeTrace 联合轨迹与事件">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b pb-2.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Activity className="size-4 text-primary" />
                <h3>闭环响应</h3>
                <span role="status" className="axis-status-pill" data-tone={running ? "running" : isTraceStale ? "stale" : "fresh"}>
                  {running ? "正在求解…" : isTraceStale ? "参数已改 · 当前为上次曲线" : "结果与当前配置一致"}
                </span>
                <span className="mono rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                  末端 ({activeFrame.tipPoseMm.map((v) => v.toFixed(2)).join(", ")}) mm
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {trace.axisSummaries.length > 1 && (
                <div role="group" aria-label="切换观察轴" className="flex min-w-0 flex-wrap items-center gap-1 rounded border bg-background/60 p-0.5">
                  {trace.axisSummaries.map((sum, idx) => (
                    <Button
                      key={sum.axisId}
                      size="sm"
                      type="button"
                      className="h-auto whitespace-normal px-2 text-xs"
                      aria-pressed={idx === selectedAxisIndex}
                      variant={idx === selectedAxisIndex ? "secondary" : "ghost"}
                      onClick={() => setSelectedAxisIndex(idx)}
                    >
                      {sum.axisName}
                    </Button>
                  ))}
                </div>
              )}
              {stopTime != null && (
                <Button size="sm" variant="secondary" className="text-xs" onClick={() => seekTime(stopTime)}>
                  定位急停 · {stopTime} ms
                </Button>
              )}
              {trace.events.length > 0 && (
                <Button size="sm" variant="outline" className="px-2.5 text-xs" onClick={() => openInspector("events")}>
                  <Layers className="size-3.5" />跃迁事件 ({trace.events.length})
                </Button>
              )}
              <Button size="sm" variant="outline" className="px-2.5 text-xs" onClick={() => openInspector("calibration")}>
                <Activity className="size-3.5" />实机录波对标
              </Button>
            </div>
          </div>

          <div className="axis-scrub">
            <Button size="sm" variant="outline" disabled={trace.frames.length < 2} onClick={() => {
              if (!playing && frameIndex >= trace.frames.length - 1) setFrameIndex(0);
              setPlaying(!playing);
            }}>
              {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              {playing ? "暂停回放" : "同步回放"}
            </Button>
            <output aria-label="闭环采样时间">{activeFrame.timeMs} ms</output>
            <input
              type="range"
              aria-label="闭环轨迹时间滑块"
              aria-valuetext={`${activeFrame.timeMs} 毫秒`}
              min={0}
              max={trace.frames.length - 1}
              value={frameIndex}
              onChange={(e) => {
                setPlaying(false);
                setFrameIndex(Number(e.target.value));
              }}
            />
            <span className="mono text-xs text-muted-foreground">共 {trace.durationMs} ms</span>
            <div className="flex flex-wrap items-center gap-1">
              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => seekTime(0)}>
                起点
              </Button>
              {trace.durationMs >= 100 && (
                <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => seekTime(100)}>
                  100 ms
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => seekTime(trace.durationMs)}>
                终点
              </Button>
            </div>
          </div>

          {inspectAxis && inspectAxisLive && (
            <dl className="axis-values" aria-label="闭环采样值">
              <div>
                <dt className="truncate" title={inspectAxis.axisName}>位移 · {inspectAxis.axisName}</dt>
                <dd className="text-sky-300">{inspectAxisLive.positionMm.toFixed(3)}<small>mm</small></dd>
                <p className="mt-1 text-xs text-muted-foreground">终停 {inspectAxis.finalPositionMm.toFixed(3)} mm</p>
              </div>
              <div>
                <dt>进给速度</dt>
                <dd>{inspectAxisLive.velocityMmS.toFixed(1)}<small>mm/s</small></dd>
                <p className="mt-1 text-xs text-muted-foreground">电机 {inspectAxisLive.speedRpm.toFixed(0)} rpm</p>
              </div>
              <div>
                <dt>电磁转矩</dt>
                <dd>{inspectAxisLive.motorTorqueNm.toFixed(3)}<small>N·m</small></dd>
                <p className="mt-1 text-xs text-muted-foreground">推力 {inspectAxisLive.axialForceN.toFixed(1)} N</p>
              </div>
              <div>
                <dt>限位与探针锁存 <span className="hidden sm:inline">(0x60BA)</span></dt>
                <dd><span className={`text-sm ${inspectAxisLive.stopLatched ? "text-amber-300" : "text-emerald-300"}`}>
                  {inspectAxisLive.stopLatched ? "急停锁存生效" : "CiA 402 闭环跟踪"}
                </span></dd>
                <p className="mt-1 text-xs text-muted-foreground">
                  {inspectAxis.touchProbeLatchedMm != null && <>探针 {inspectAxis.touchProbeLatchedMm.toFixed(3)} mm · </>}
                  {inspectAxis.stopTriggeredAtMs !== null
                    ? `滑行 ${(inspectAxis.brakingDistanceMm ?? 0).toFixed(2)} mm`
                    : "全程未触限位"}
                </p>
              </div>
            </dl>
          )}

          {/* Side-by-Side Stage: Waveform Plot + Coupled 3D Feed Screw Viewport */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-2.5">
              {inspectAxis && (
                <AxisTracePlot
                  trace={trace}
                  draft={draft}
                  axisId={inspectAxis.axisId}
                  activeTimeMs={activeFrame.timeMs}
                  stopTriggeredAtMs={inspectAxis.stopTriggeredAtMs}
                  touchProbeLatchedMm={inspectAxis.touchProbeLatchedMm ?? null}
                  overlayPoints={primaryComparison?.axisId === inspectAxis.axisId ? primaryComparison.overlayPoints : undefined}
                  onScrubTimeMs={seekTime}
                />
              )}
              <div className="grid gap-1.5">
                {draft.sensors.map((s) => (
                  <div key={s.id} className="mono flex items-center justify-between gap-2 rounded border bg-background/60 px-2.5 py-1.5 text-xs">
                    <span className="min-w-0 truncate">{s.name}</span>
                    <span className={`shrink-0 whitespace-nowrap ${activeFrame.sensorTriggered[s.id] ? "font-semibold text-amber-300" : "text-emerald-300"}`}>
                      {activeFrame.sensorTriggered[s.id] ? "触发" : "未触发"} ({activeFrame.sensorVoltageV[s.id]?.toFixed(1)} V)
                    </span>
                  </div>
                ))}
                {draft.diChannels.map((d) => (
                  <div key={d.id} className="mono flex items-center justify-between gap-2 rounded border bg-background/60 px-2.5 py-1.5 text-xs">
                    <span className="min-w-0 truncate">{d.name}</span>
                    <span className={`shrink-0 whitespace-nowrap ${activeFrame.diState[d.id] ? "font-semibold text-primary" : "text-muted-foreground"}`}>
                      {activeFrame.diState[d.id] ? "DI = ON (1)" : "DI = OFF (0)"}
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">Modelica WASM 与离散开关联算 · 点击或按住拖拽曲线刷选，聚焦后可用 ← / → 逐帧微调</p>
            </div>

            {feedVisual && (
              <div className="min-w-0">
                <Suspense fallback={<p role="status" className="py-6 text-center text-xs text-muted-foreground">正在加载三维可动视口…</p>}>
                  <ArticulatedAssemblyViewport
                    compact
                    hideHeader
                    workspace={feedVisual.workspace}
                    assembly={feedVisual.assembly}
                    externalCommands={drivenFeedCommands}
                    externalStatusLabel={`三维回放 · ${activeFrame.timeMs} ms`}
                  />
                </Suspense>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Tabbed Engineering Inspector */}
      <section ref={inspectorRef} tabIndex={-1} className="surface scroll-mt-28 space-y-3.5 p-4 focus:outline-none" aria-label="系统参数与对标检查器">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold">参数与验证</h3>
          <Button size="sm" variant="ghost" className="text-xs" onClick={() => {
            runRef.current?.focus({ preventScroll: true });
            runRef.current?.scrollIntoView({ block: "start" });
          }}>返回运行区</Button>
        </div>
        <div role="tablist" aria-label="工程检查器分页" className="flex flex-wrap gap-1 border-b pb-2.5">
          <Button
            size="sm"
            type="button"
            role="tab"
            aria-selected={inspectorTab === "axes"}
            variant={inspectorTab === "axes" ? "secondary" : "ghost"}
            className="h-8 gap-1.5 px-3 text-xs"
            onClick={() => setInspectorTab("axes")}
          >
            <SlidersHorizontal className="size-3.5" />
            轴传动与控制器 ({draft.axes.length})
          </Button>
          <Button
            size="sm"
            type="button"
            role="tab"
            aria-selected={inspectorTab === "wiring"}
            variant={inspectorTab === "wiring" ? "secondary" : "ghost"}
            className="h-8 gap-1.5 px-3 text-xs"
            onClick={() => setInspectorTab("wiring")}
          >
            <Cable className="size-3.5" />
            限位滤波与接线 ({draft.wires.length})
          </Button>
          <Button
            size="sm"
            type="button"
            role="tab"
            aria-selected={inspectorTab === "calibration"}
            variant={inspectorTab === "calibration" ? "secondary" : "ghost"}
            className="h-8 gap-1.5 px-3 text-xs"
            onClick={() => setInspectorTab("calibration")}
          >
            <Activity className="size-3.5" />
            实机录波对标与标定
          </Button>
          <Button
            size="sm"
            type="button"
            role="tab"
            aria-selected={inspectorTab === "events"}
            variant={inspectorTab === "events" ? "secondary" : "ghost"}
            className="h-8 gap-1.5 px-3 text-xs"
            onClick={() => setInspectorTab("events")}
          >
            <Layers className="size-3.5" />
            离散信号跃迁日志 ({trace?.events.length ?? 0})
          </Button>
        </div>

        {inspectorTab === "axes" && (
          <div className="grid gap-3 lg:grid-cols-2">
            {draft.axes.map((axis, idx) => {
              const ctrl = draft.controllers.find((c) => c.axisId === axis.id)!;
              const badge = provenanceBadge(axis.provenance);
              const commAxis = commissioningPack?.axes[idx];
              return (
                <div key={axis.id} className="space-y-2.5 rounded-md border bg-background/60 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2 border-b pb-2">
                    <span className="font-semibold text-foreground">{axis.name}</span>
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}>{badge.label}</span>
                  </div>
                  {commAxis && (
                    <div className="mono grid grid-cols-3 gap-1.5 rounded border border-primary/20 bg-primary/[0.04] px-2.5 py-1.5 text-[10.5px] text-muted-foreground">
                      <span>惯量比 λ = <strong className="text-foreground">{commAxis.inertiaRatio.toFixed(2)}</strong></span>
                      <span>当量 <strong className="text-foreground">{Math.round(commAxis.countsPerMm).toLocaleString("zh-CN")}</strong> p/mm</span>
                      <span>安全 a_max <strong className="text-foreground">{(commAxis.maxSafeAccelerationMmS2 / 1000).toFixed(2)}</strong> m/s²</span>
                    </div>
                  )}
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label>
                      <span className="field-label">伺服驱动器</span>
                      <select
                        className="h-8 w-full rounded border bg-background px-2 text-xs"
                        value={axis.driveKey}
                        onChange={(e) => {
                          const axes = draft.axes.map((a, i) => (i === idx ? { ...a, driveKey: e.target.value } : a));
                          setDraft({ ...draft, axes });
                          markTraceStale();
                        }}
                      >
                        {drives.map((d) => <option key={packageKey(d)} value={packageKey(d)}>{d.model} · {d.revision}</option>)}
                      </select>
                    </label>
                    <label>
                      <span className="field-label">伺服电机</span>
                      <select
                        className="h-8 w-full rounded border bg-background px-2 text-xs"
                        value={axis.motorKey}
                        onChange={(e) => {
                          const axes = draft.axes.map((a, i) => (i === idx ? { ...a, motorKey: e.target.value } : a));
                          setDraft({ ...draft, axes });
                          markTraceStale();
                        }}
                      >
                        {motors.map((m) => <option key={packageKey(m)} value={packageKey(m)}>{m.model} · {m.revision}</option>)}
                      </select>
                    </label>
                    <label>
                      <span className="field-label">滚珠丝杠</span>
                      <select
                        className="h-8 w-full rounded border bg-background px-2 text-xs"
                        value={axis.screwKey}
                        onChange={(e) => {
                          const axes = draft.axes.map((a, i) => (i === idx ? { ...a, screwKey: e.target.value } : a));
                          setDraft({ ...draft, axes });
                          markTraceStale();
                        }}
                      >
                        {screws.map((s) => <option key={packageKey(s)} value={packageKey(s)}>{s.model}</option>)}
                      </select>
                    </label>
                    <label>
                      <span className="field-label">移动工作台</span>
                      <select
                        className="h-8 w-full rounded border bg-background px-2 text-xs"
                        value={axis.tableKey}
                        onChange={(e) => {
                          const axes = draft.axes.map((a, i) => (i === idx ? { ...a, tableKey: e.target.value } : a));
                          setDraft({ ...draft, axes });
                          markTraceStale();
                        }}
                      >
                        {tables.map((t) => <option key={packageKey(t)} value={packageKey(t)}>{t.model}</option>)}
                      </select>
                    </label>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <label>
                      <span className="field-label">目标位移 (mm)</span>
                      <Input
                        type="number"
                        className="h-8 text-xs"
                        value={ctrl.targetMm}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!Number.isFinite(v)) return;
                          setDraft({
                            ...draft,
                            controllers: draft.controllers.map((c) => (c.id === ctrl.id ? { ...c, targetMm: v } : c)),
                          });
                          markTraceStale();
                        }}
                      />
                    </label>
                    <label>
                      <span className="field-label">巡航速度 (mm/s)</span>
                      <Input
                        type="number"
                        min={1}
                        className="h-8 text-xs"
                        value={ctrl.cruiseVelocityMmS}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!(v > 0)) return;
                          setDraft({
                            ...draft,
                            controllers: draft.controllers.map((c) => (c.id === ctrl.id ? { ...c, cruiseVelocityMmS: v } : c)),
                          });
                          markTraceStale();
                        }}
                      />
                    </label>
                    <label>
                      <span className="field-label">安装/编码器极性</span>
                      <select
                        className="h-8 w-full rounded border bg-background px-2 text-xs"
                        value={axis.factor ?? 1}
                        onChange={(e) => {
                          const factor = Number(e.target.value) === -1 ? -1 : 1;
                          setDraft({
                            ...draft,
                            axes: draft.axes.map((a, i) => (i === idx ? { ...a, factor } : a)),
                          });
                          markTraceStale();
                        }}
                      >
                        <option value={1}>正向 (+1)</option>
                        <option value={-1}>反向 (-1)</option>
                      </select>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {inspectorTab === "wiring" && (
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="space-y-2.5">
              {draft.sensors.map((s, idx) => {
                const badge = provenanceBadge(s.provenance);
                return (
                  <div key={s.id} className="grid grid-cols-3 gap-2 rounded-md border bg-background/60 p-3 text-xs">
                    <div className="col-span-3 flex items-center justify-between">
                      <span className="font-semibold">{s.name}</span>
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}>{badge.label}</span>
                    </div>
                    <label>
                      <span className="field-label">触发位置 (mm)</span>
                      <Input
                        type="number"
                        placeholder="必填"
                        className="h-8 text-xs"
                        value={s.triggerPositionMm ?? ""}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          const v = raw === "" ? undefined : Number(raw);
                          setDraft({
                            ...draft,
                            sensors: draft.sensors.map((item, i) =>
                              i === idx
                                ? { ...item, triggerPositionMm: v, provenance: v !== undefined ? "confirmed" : "pending" }
                                : item,
                            ),
                          });
                          markTraceStale();
                        }}
                      />
                    </label>
                    <label>
                      <span className="field-label">触点逻辑</span>
                      <select
                        className="h-8 w-full rounded border bg-background px-2 text-xs"
                        value={s.normallyClosed ? "nc" : "no"}
                        onChange={(e) => {
                          const nc = e.target.value === "nc";
                          setDraft({
                            ...draft,
                            sensors: draft.sensors.map((item, i) => (i === idx ? { ...item, normallyClosed: nc } : item)),
                          });
                          markTraceStale();
                        }}
                      >
                        <option value="nc">常闭 (NC)</option>
                        <option value="no">常开 (NO)</option>
                      </select>
                    </label>
                    <label>
                      <span className="field-label">触发模式</span>
                      <select
                        className="h-8 w-full rounded border bg-background px-2 text-xs"
                        value={s.triggerMode}
                        onChange={(e) => {
                          const mode = e.target.value as typeof s.triggerMode;
                          setDraft({
                            ...draft,
                            sensors: draft.sensors.map((item, i) => (i === idx ? { ...item, triggerMode: mode } : item)),
                          });
                          markTraceStale();
                        }}
                      >
                        <option value="positive_overtravel">正超程 &gt;=</option>
                        <option value="negative_overtravel">负超程 &lt;=</option>
                        <option value="window">感应窗口</option>
                      </select>
                    </label>
                  </div>
                );
              })}
              {draft.diChannels.map((di, idx) => {
                const badge = provenanceBadge(di.provenance);
                return (
                  <div key={di.id} className="grid grid-cols-2 gap-2 rounded-md border bg-background/60 p-3 text-xs">
                    <div className="col-span-2 flex items-center justify-between">
                      <span className="font-semibold">{di.name}</span>
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}>{badge.label}</span>
                    </div>
                    <label>
                      <span className="field-label">DI 滤波时间 (ms)</span>
                      <Input
                        type="number"
                        min={0}
                        className="h-8 text-xs"
                        value={di.filterMs ?? 10}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (!(v >= 0)) return;
                          setDraft({
                            ...draft,
                            diChannels: draft.diChannels.map((item, i) =>
                              i === idx ? { ...item, filterMs: v, provenance: "confirmed" } : item,
                            ),
                          });
                          markTraceStale();
                        }}
                      />
                    </label>
                    <label>
                      <span className="field-label">通信周期 (ms)</span>
                      <Input
                        type="number"
                        min={1}
                        max={10}
                        className="h-8 text-xs"
                        value={draft.commStepMs}
                        onChange={(e) => {
                          const v = Math.round(Number(e.target.value));
                          if (v < 1 || v > 10) return;
                          setDraft({ ...draft, commStepMs: v });
                          markTraceStale();
                        }}
                      />
                    </label>
                  </div>
                );
              })}
            </div>

            <div className="space-y-2 rounded-md border bg-background/40 p-3 text-xs">
              <h4 className="font-semibold">数字量信号与控制器连线（{draft.wires.length} 条）</h4>
              <div className="space-y-1.5">
                {draft.wires.map((w, idx) => {
                  const badge = provenanceBadge(w.provenance);
                  return (
                    <div key={w.id} className="flex flex-wrap items-center justify-between gap-2 rounded border bg-background/70 px-2.5 py-1.5">
                      <span className="mono break-all text-[11px]">
                        {w.from.nodeId}.{w.from.portId} ──▶ {w.to.nodeId}.{w.to.portId}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {w.to.kind === "controller" && (
                          <button
                            type="button"
                            className={`rounded border px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                              w.invert ? "border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20" : "hover:bg-muted"
                            }`}
                            onClick={() => {
                              setDraft({
                                ...draft,
                                wires: draft.wires.map((item, i) =>
                                  i === idx ? { ...item, invert: !item.invert, provenance: "confirmed" } : item,
                                ),
                              });
                              markTraceStale();
                            }}
                          >
                            {w.invert ? "常闭取反 (-not)" : "直通逻辑"}
                          </button>
                        )}
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}>{badge.label}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {inspectorTab === "calibration" && (
          inspectAxis && trace ? (
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-semibold">实机资产绑定与示波器录波对标（{inspectAxis.axisName}）</h4>
                  <p className="text-muted-foreground">{verificationStatus.detail}</p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const rows = trace.frames
                      .filter((_, i) => i % 5 === 0 || i === trace.frames.length - 1)
                      .map((f) => {
                        const a = f.axes[inspectAxis.axisId];
                        return `${f.timeMs},${a.positionMm.toFixed(4)},${a.velocityMmS.toFixed(2)},${a.stopLatched ? 1 : 0}`;
                      });
                    setFieldCsvText(["timeMs,positionMm,velocityMmS,limitTriggered", ...rows].join("\n"));
                  }}
                >
                  生成示例录波 CSV（对齐本轴列格式）
                </Button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-3">
                <label>
                  <span className="field-label">实机资产序列号 (S/N)</span>
                  <Input className="h-8 text-xs" value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} />
                </label>
                <label>
                  <span className="field-label">标定修订号</span>
                  <Input className="h-8 text-xs" value={calVersion} onChange={(e) => setCalVersion(e.target.value)} />
                </label>
                <label>
                  <span className="field-label">实测修正总质量 (kg，可选)</span>
                  <Input type="number" step="0.1" placeholder="保留当前质量" className="h-8 text-xs" value={calMassInput} onChange={(e) => setCalMassInput(e.target.value)} />
                </label>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="field-label">1. 主标定录波 CSV（timeMs,positionMm,velocityMmS,limitTriggered）</span>
                  <Textarea className="mono h-24 text-xs" value={fieldCsvText} onChange={(e) => setFieldCsvText(e.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={!fieldCsvText.trim()} onClick={() => runFieldCompare("primary_calibration")}>比对主录波</Button>
                    <Button size="sm" variant="secondary" onClick={applyMeasuredRevision}>保存实测标定修订</Button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <span className="field-label">2. 独立第二工况复验 CSV（完成双工况实测复验）</span>
                  <Textarea className="mono h-24 text-xs" value={reverifyCsvText} onChange={(e) => setReverifyCsvText(e.target.value)} />
                  <Button size="sm" variant="outline" disabled={!reverifyCsvText.trim()} onClick={() => runFieldCompare("independent_reverify")}>比对独立复验录波</Button>
                </div>
              </div>
              {(primaryComparison || reverifyComparison) && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {[primaryComparison, reverifyComparison].filter((r): r is FieldComparisonReport => r !== null).map((rep) => (
                    <div key={rep.profileRole} className="rounded border bg-background/60 p-2.5">
                      <p className="font-medium">{rep.datasetLabel} · {rep.withinTolerance ? "容差内通过" : "超差"}</p>
                      <p className="mono mt-0.5 text-muted-foreground">
                        RMS {rep.rmsPositionErrorMm.toFixed(3)} mm · 终停差 {rep.finalPositionErrorMm.toFixed(3)} mm · 峰速差 {rep.peakVelocityErrorMmS.toFixed(2)} mm/s
                        {rep.limitTriggerTimeErrorMs !== null ? ` · 限位时刻差 ${rep.limitTriggerTimeErrorMs.toFixed(1)} ms` : ""}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">请先运行闭环仿真，再导入实机示波器 CSV 进行双工况录波对标。</p>
          )
        )}

        {inspectorTab === "events" && (
          !trace ? (
            <p className="text-xs text-muted-foreground">运行闭环仿真后可查看传感器触发与急停锁存的完整时间轴跃迁日志。</p>
          ) : trace.events.length === 0 ? (
            <p className="text-xs text-muted-foreground">本次运行期间开关及限位状态未发生跃迁。</p>
          ) : (
            <ul className="max-h-56 space-y-1 overflow-y-auto text-xs">
              {trace.events.map((ev, i) => {
                const isActive = activeFrame?.timeMs === ev.timeMs;
                return (
                  <li key={i}>
                    <button
                      type="button"
                      aria-current={isActive ? "true" : undefined}
                      className={`flex w-full items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-left transition-colors ${
                        isActive
                          ? "border-primary/60 bg-primary/10 text-foreground"
                          : "bg-background/50 hover:border-primary/40 hover:bg-muted/40"
                      }`}
                      onClick={() => {
                        seekTime(ev.timeMs);
                        plotRef.current?.focus({ preventScroll: true });
                        plotRef.current?.scrollIntoView({ block: "start" });
                      }}
                    >
                      <span className="mono shrink-0 font-semibold text-primary">{ev.timeMs} ms</span>
                      <span className="flex-1 truncate">{ev.detail}</span>
                      <span className="text-[11px] text-muted-foreground">{isActive ? "当前帧" : "跳至此帧"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        )}
      </section>
    </div>
  );
}

type ScopeChannelMode = "position" | "velocity_error" | "torque";

function AxisTracePlot({
  trace,
  draft,
  axisId,
  activeTimeMs,
  stopTriggeredAtMs,
  touchProbeLatchedMm,
  overlayPoints,
  onScrubTimeMs,
}: {
  trace: RuntimeTrace;
  draft: TwinSystemAssembly;
  axisId: string;
  activeTimeMs: number;
  stopTriggeredAtMs: number | null;
  touchProbeLatchedMm: number | null;
  overlayPoints?: readonly { readonly timeMs: number; readonly measPositionMm: number }[];
  onScrubTimeMs?: (timeMs: number) => void;
}) {
  const [channelMode, setChannelMode] = useState<ScopeChannelMode>("position");
  const draggingRef = useRef(false);
  const frames = trace.frames;
  if (frames.length < 2) return null;

  const axisSensors = draft.sensors.filter((s) => s.axisId === axisId);
  const logicLanes: Array<{ id: string; label: string; color: string; sample: (f: RuntimeTrace["frames"][number]) => boolean }> = [
    ...axisSensors.slice(0, 2).map((s) => ({
      id: `sensor-${s.id}`,
      label: `传感器 ${s.name}`,
      color: "#fbbf24",
      sample: (f: RuntimeTrace["frames"][number]) => Boolean(f.sensorTriggered[s.id]),
    })),
    ...draft.diChannels.slice(0, 2).map((d) => ({
      id: `di-${d.id}`,
      label: `滤波 ${d.name}`,
      color: "#38bdf8",
      sample: (f: RuntimeTrace["frames"][number]) => Boolean(f.diState[d.id]),
    })),
    {
      id: `stop-${axisId}`,
      label: "急停锁存 (QuickStop)",
      color: "#fb7185",
      sample: (f: RuntimeTrace["frames"][number]) => Boolean(f.axes[axisId]?.stopLatched),
    },
  ];

  const w = 640;
  const analogH = 162;
  const padL = 65;
  const padR = 24;
  const padT = 16;
  const laneGap = 28;
  const logicTop = padT + analogH + 16;
  const logicTotalH = logicLanes.length * laneGap;
  const padB = 26;
  const h = logicTop + logicTotalH + padB;
  const innerW = w - padL - padR;

  const primarySeries = frames.map((f) => {
    const ax = f.axes[axisId];
    if (channelMode === "velocity_error") return ax.velocityMmS;
    if (channelMode === "torque") return ax.motorTorqueNm;
    return ax.positionMm;
  });
  const secondarySeries = frames.map((f) => {
    const ax = f.axes[axisId];
    if (channelMode === "velocity_error") return (ax.followingErrorMm ?? ax.positionMm - ax.commandMm) * 10;
    if (channelMode === "torque") return ax.axialForceN * 0.01;
    return ax.commandMm;
  });

  const allVals = [
    ...primarySeries,
    ...secondarySeries,
    ...(channelMode === "position" ? (overlayPoints?.map((p) => p.measPositionMm) ?? []) : []),
  ];
  const rawMin = Math.min(...allVals, 0);
  const rawMax = Math.max(...allVals, channelMode === "torque" ? 0.2 : 1);
  const margin = Math.max(1e-4, (rawMax - rawMin) * 0.06);
  const minP = rawMin - margin;
  const maxP = rawMax + margin;
  const spanP = Math.max(1e-6, maxP - minP);
  const totalMs = Math.max(1, trace.durationMs);

  const xAt = (t: number) => padL + (t / totalMs) * innerW;
  const yAt = (v: number) => padT + analogH - ((v - minP) / spanP) * analogH;
  const step = Math.max(1, Math.floor(frames.length / 240));
  const sampledIdx = frames
    .map((_, idx) => idx)
    .filter((idx) => idx % step === 0 || idx === frames.length - 1);

  const secondaryPath = sampledIdx
    .map((idx, i) => `${i ? "L" : "M"}${xAt(frames[idx].timeMs).toFixed(1)},${yAt(secondarySeries[idx]).toFixed(1)}`)
    .join("");
  const primaryPath = sampledIdx
    .map((idx, i) => `${i ? "L" : "M"}${xAt(frames[idx].timeMs).toFixed(1)},${yAt(primarySeries[idx]).toFixed(1)}`)
    .join("");
  const measPath =
    channelMode === "position" && overlayPoints && overlayPoints.length > 1
      ? overlayPoints.map((p, i) => `${i ? "L" : "M"}${xAt(p.timeMs).toFixed(1)},${yAt(p.measPositionMm).toFixed(1)}`).join("")
      : "";

  const probeEvent = trace.events.find((e) => e.channel === `probe:${axisId}.latched`);
  const cursorX = xAt(activeTimeMs);
  const activeFrameIdx = frames.findIndex((f) => f.timeMs === activeTimeMs);
  const activeVal = activeFrameIdx >= 0 ? primarySeries[activeFrameIdx] : undefined;
  const yTicks = [0, 0.5, 1].map((r) => minP + r * spanP);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => Math.round(r * totalMs));

  const unitSuffix = channelMode === "torque" ? "N·m" : channelMode === "velocity_error" ? "mm/s" : "mm";

  return (
    <div className="surface-inset p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div role="group" aria-label="示波器通道切换" className="flex flex-wrap items-center gap-1 rounded border bg-background/60 p-0.5">
          {(
            [
              { id: "position", label: "位置与指令" },
              { id: "velocity_error", label: "速度与跟随误差" },
              { id: "torque", label: "转矩与推力" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={channelMode === tab.id}
              onClick={() => setChannelMode(tab.id)}
              className={`rounded px-2 py-1.5 text-xs font-medium transition-colors ${
                channelMode === tab.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-3.5 bg-sky-400" />
            {channelMode === "position" ? "实际位移" : channelMode === "velocity_error" ? "进给速度" : "电磁转矩"}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-3.5 border-t-2 border-dashed border-slate-400" />
            {channelMode === "position" ? "CSP 指令" : channelMode === "velocity_error" ? "跟随误差×10" : "轴向推力×0.01"}
          </span>
          {measPath && (
            <span className="inline-flex items-center gap-1">
              <span className="h-0.5 w-3.5 bg-emerald-400" />实测录波
            </span>
          )}
        </div>
      </div>

      <div className="overflow-x-auto thin-scrollbar">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="axis-trace-interactive w-full min-w-[480px] cursor-crosshair select-none touch-none"
        tabIndex={onScrubTimeMs ? 0 : undefined}
        role={onScrubTimeMs ? "slider" : "img"}
        aria-label={`时间 ${activeTimeMs} 毫秒的指令、响应与信号轨迹，支持按住拖拽与左右方向键微调`}
        aria-valuemin={onScrubTimeMs ? 0 : undefined}
        aria-valuemax={onScrubTimeMs ? totalMs : undefined}
        aria-valuenow={onScrubTimeMs ? activeTimeMs : undefined}
        onPointerDown={(e) => {
          if (!onScrubTimeMs || e.button !== 0) return;
          draggingRef.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const rect = e.currentTarget.getBoundingClientRect();
          const svgX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * w;
          const ratio = Math.max(0, Math.min(1, (svgX - padL) / innerW));
          onScrubTimeMs(ratio * totalMs);
        }}
        onPointerMove={(e) => {
          if (!onScrubTimeMs || !draggingRef.current) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const svgX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * w;
          const ratio = Math.max(0, Math.min(1, (svgX - padL) / innerW));
          onScrubTimeMs(ratio * totalMs);
        }}
        onPointerUp={(e) => {
          draggingRef.current = false;
          if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        onKeyDown={(e) => {
          if (!onScrubTimeMs) return;
          const curIdx = activeFrameIdx >= 0 ? activeFrameIdx : nearestSample(frames, activeTimeMs);
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
            e.preventDefault();
            const prev = frames[Math.max(0, curIdx - 1)];
            if (prev) onScrubTimeMs(prev.timeMs);
          } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
            e.preventDefault();
            const next = frames[Math.min(frames.length - 1, curIdx + 1)];
            if (next) onScrubTimeMs(next.timeMs);
          } else if (e.key === "Home") {
            e.preventDefault();
            onScrubTimeMs(frames[0].timeMs);
          } else if (e.key === "End") {
            e.preventDefault();
            onScrubTimeMs(frames[frames.length - 1].timeMs);
          }
        }}
      >
        {yTicks.map((val, idx) => {
          const y = yAt(val);
          return (
            <g key={idx}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="currentColor" strokeOpacity={0.1} strokeDasharray="3 3" />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="12" fill="currentColor" fillOpacity={0.75}>
                {val.toFixed(channelMode === "torque" ? 2 : 1)} {idx === 2 ? unitSuffix : ""}
              </text>
            </g>
          );
        })}

        {xTicks.map((ms, idx) => {
          const x = xAt(ms);
          return (
            <g key={idx}>
              <line x1={x} y1={padT} x2={x} y2={logicTop + logicTotalH} stroke="currentColor" strokeOpacity={0.08} />
              <text x={x} y={logicTop + logicTotalH + 16} textAnchor="middle" fontSize="12" fill="currentColor" fillOpacity={0.75}>
                {ms} ms
              </text>
            </g>
          );
        })}

        <line x1={padL} y1={padT + analogH} x2={w - padR} y2={padT + analogH} stroke="currentColor" strokeOpacity={0.25} />
        <line x1={padL} y1={padT} x2={padL} y2={logicTop + logicTotalH} stroke="currentColor" strokeOpacity={0.25} />

        {/* Analog Traces */}
        <path d={secondaryPath} fill="none" stroke="#94a3b8" strokeDasharray="4 3" strokeWidth={1.5} />
        <path d={primaryPath} fill="none" stroke="#38bdf8" strokeWidth={2.2} />
        {measPath && <path d={measPath} fill="none" stroke="#34d399" strokeWidth={1.8} strokeDasharray="2 2" />}

        {/* TouchProbe Sub-Millisecond Marker */}
        {probeEvent && (
          <g>
            <line
              x1={xAt(probeEvent.timeMs)}
              y1={padT}
              x2={xAt(probeEvent.timeMs)}
              y2={logicTop + logicTotalH}
              stroke="#a78bfa"
              strokeDasharray="2 2"
              strokeWidth={1.2}
            />
            {touchProbeLatchedMm !== null && (
              <text x={Math.max(padL + 4, xAt(probeEvent.timeMs) - 102)} y={padT + 28} fontSize="12" fill="#c4b5fd">
                探针 {touchProbeLatchedMm.toFixed(2)}mm
              </text>
            )}
          </g>
        )}

        {/* QuickStop Trigger Marker */}
        {stopTriggeredAtMs !== null && (
          <g>
            <line
              x1={xAt(stopTriggeredAtMs)}
              y1={padT}
              x2={xAt(stopTriggeredAtMs)}
              y2={logicTop + logicTotalH}
              stroke="#fb7185"
              strokeDasharray="4 3"
              strokeWidth={1.3}
            />
            <text x={Math.min(xAt(stopTriggeredAtMs) + 4, w - 90)} y={padT + 11} fontSize="12" fill="#fda4af">
              急停 {stopTriggeredAtMs}ms
            </text>
          </g>
        )}

        {/* Synchronized Discrete Logic Analyzer Lanes */}
        {logicLanes.map((lane, lIdx) => {
          const baseY = logicTop + (lIdx + 1) * laneGap - 3;
          const highY = baseY - 10;
          let dPath = "";
          for (let i = 0; i < sampledIdx.length; i++) {
            const f = frames[sampledIdx[i]];
            const x = xAt(f.timeMs);
            const y = lane.sample(f) ? highY : baseY;
            if (i === 0) {
              dPath += `M${x.toFixed(1)},${y.toFixed(1)}`;
            } else {
              const prevY = lane.sample(frames[sampledIdx[i - 1]]) ? highY : baseY;
              if (prevY !== y) dPath += `L${x.toFixed(1)},${prevY.toFixed(1)}`;
              dPath += `L${x.toFixed(1)},${y.toFixed(1)}`;
            }
          }
          return (
            <g key={lane.id}>
              <line x1={padL} y1={baseY} x2={w - padR} y2={baseY} stroke="currentColor" strokeOpacity={0.1} />
              <text x={padL} y={highY - 4} fontSize="11" fill="currentColor" fillOpacity={0.75}>
                {lane.label}
              </text>
              <path d={dPath} fill="none" stroke={lane.color} strokeWidth={1.6} />
            </g>
          );
        })}

        {/* Time Scrub Cursor */}
        <line x1={cursorX} y1={padT} x2={cursorX} y2={logicTop + logicTotalH} stroke="#f59e0b" strokeWidth={1.5} />
        {activeVal !== undefined && (
          <circle cx={cursorX} cy={yAt(activeVal)} r={3.8} fill="#f59e0b" stroke="#0b100e" strokeWidth={1.5} />
        )}
      </svg>
      </div>
    </div>
  );
}
