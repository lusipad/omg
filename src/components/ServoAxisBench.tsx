import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FolderInput,
  GitCompareArrows,
  Pin,
  PinOff,
  Play,
  RefreshCw,
} from "lucide-react";
import { Link } from "react-router";
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { studioHref } from "@contracts/studio-navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { nearestSample } from "@/lib/axis-response";
import {
  alignBaselineSample,
  buildComparisonServoCsv,
  buildSingleServoCsv,
  describeConditionDiff,
  findPeakSpeedIndex,
  formatConditionCompact,
  formatRatioBadge,
  formatServoNumber as formatValue,
  formatSignedDelta,
  INOVANCE_DASSL_ARCHIVE,
  INOVANCE_DASSL_DELTA_1X_TO_5X_DEG,
  mergeServoChartSeries,
  type AlignedBaselinePoint,
  type MergedServoPoint,
  type ServoRunCondition,
  type ServoRunSnapshot,
  type ServoSample,
  type ServoSolverKind,
} from "@/lib/servo-comparison";
import "./AxisWorkbench.css";
import { downloadBlob } from "@/lib/download";
import { hasServoRole, tryResolveServoDriveRatings, tryResolveServoMotorRatings } from "@contracts/device-model-binding";
import { bindModelicaServo, modelicaServoInfo, MODELICA_SERVO_LIBRARY, MODELICA_SERVO_REF } from "@contracts/modelica-servo";
import { packageKey, type DevicePackage } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { assembleServoAxis, isCompatibleServoPair, SERVO_AXIS_MODEL, simulateServoAxis, type ServoAxisConfig } from "@contracts/servo-axis";
import modelicaArtifact from "../../public/modelica/runtime/manifest.json";

type Props = {
  workspace: TwinWorkspace;
  onChange: (next: TwinWorkspace) => void;
  onTrialReady?: (ready: boolean) => void;
  preferred?: { driveKey?: string; motorKey?: string };
};

type Solver = ServoSolverKind | "missing";
type ErrorStage = "validation" | "binding" | "solve";
type RunError = { stage: ErrorStage; message: string };
type PredictionChoice = "less" | "more" | null;

const modelLabel = `${MODELICA_SERVO_REF.id} ${MODELICA_SERVO_REF.version}`;
const modelSource = import.meta.env.BASE_URL + "modelica/" + MODELICA_SERVO_LIBRARY.source;
const modelGuide = "https://github.com/lusipad/omg/blob/main/docs/Modelica伺服轴.md";
const quickRatios = [0, 1, 3, 5, 10] as const;

const positionColor = "#62dfb0";
const speedColor = "#80c0f5";
const targetColor = "#e7bc72";
const baselineColor = "#f59e0b";
const selectStyle = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm";

function solverFor(axis?: ServoAxisConfig): Solver {
  if (!axis) return "modelica";
  if (!axis.modelRef) return "legacy";
  return axis.modelRef.id === MODELICA_SERVO_REF.id && axis.modelRef.version === MODELICA_SERVO_REF.version ? "modelica" : "missing";
}

function axisSignature(axis?: ServoAxisConfig) {
  return axis ? JSON.stringify([axis.driveKey, axis.motorKey, axis.targetDeg, axis.loadInertiaRatio, axis.modelRef?.id, axis.modelRef?.version]) : "";
}

function initialForm(axis?: ServoAxisConfig, preferred?: Props["preferred"]) {
  return {
    origin: axisSignature(axis),
    driveChoice: preferred?.driveKey ?? "",
    motorChoice: preferred?.motorKey ?? "",
    angle: String(axis?.targetDeg ?? 90),
    load: String(axis?.loadInertiaRatio ?? 1),
    solver: solverFor(axis),
  };
}

function buildCondition(
  drive: DevicePackage | undefined,
  motor: DevicePackage | undefined,
  targetDeg: number,
  loadInertiaRatio: number,
  solver: ServoSolverKind,
): ServoRunCondition {
  return {
    driveKey: drive ? packageKey(drive) : "",
    driveLabel: drive?.model ?? "未指定驱动器",
    driveRevision: drive?.revision ?? "—",
    motorKey: motor ? packageKey(motor) : "",
    motorLabel: motor?.model ?? "未指定电机",
    motorRevision: motor?.revision ?? "—",
    targetDeg,
    loadInertiaRatio,
    solver,
    solverLabel: solver === "modelica" ? `Modelica (${modelLabel})` : "离线刚性轴 (TypeScript)",
    modelId: solver === "modelica" ? MODELICA_SERVO_REF.id : "legacy.rigid-axis",
    modelVersion: solver === "modelica" ? MODELICA_SERVO_REF.version : "1.0.0",
  };
}

function axisTicks(low: number, high: number): number[] {
  if (low === high) return [-1, 0, 1];
  const rough = (high - low) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  if (!magnitude) return [low, high];
  const choices = [1, 2, 2.5, 5, 10].map((value) => value * magnitude);
  const step = choices.reduce((best, value) => (Math.abs(value - rough) < Math.abs(best - rough) ? value : best));
  const start = Math.floor(low / step);
  const stop = Math.ceil(high / step);
  return Array.from({ length: stop - start + 1 }, (_, index) => (start + index) * step);
}

function deltaSign(delta: number): "pos" | "neg" | "zero" {
  if (Math.abs(delta) < 1e-4) return "zero";
  return delta > 0 ? "pos" : "neg";
}

function stageLabel(stage: ErrorStage): string {
  switch (stage) {
    case "validation":
      return "输入校验失败";
    case "binding":
      return "模型加载/绑定失败";
    case "solve":
      return "求解执行失败";
  }
}

function ServoDualTrace({
  merged,
  samples,
  metric,
  targetDeg,
  cursor,
  cursorIndex,
  currentLabel,
  baseline,
  baselineAligned,
  onSeek,
}: {
  merged: MergedServoPoint[];
  samples: readonly ServoSample[];
  metric: "positionDeg" | "speedRpm";
  targetDeg: number;
  cursor: ServoSample;
  cursorIndex: number;
  currentLabel: string;
  baseline?: ServoRunSnapshot | null;
  baselineAligned?: AlignedBaselinePoint | null;
  onSeek: (index: number) => void;
}) {
  const draggingRef = useRef(false);
  const position = metric === "positionDeg";
  const baselineKey = position ? "baselinePositionDeg" : "baselineSpeedRpm";
  const title = position ? "角位置（°）" : "转速（rpm）";
  const unit = position ? "°" : "rpm";
  const color = position ? positionColor : speedColor;

  const allValues: number[] = [0];
  if (position) allValues.push(targetDeg);
  if (position && baseline) allValues.push(baseline.condition.targetDeg);
  for (const pt of merged) {
    const v = pt[metric];
    const bv = pt[baselineKey];
    if (v !== undefined) allValues.push(v);
    if (bv !== undefined) allValues.push(bv);
  }

  const low = Math.min(...allValues);
  const high = Math.max(...allValues);
  const ticks = axisTicks(low, high);
  const minTick = ticks[0];
  const maxTick = ticks[ticks.length - 1];
  const padding = (maxTick - minTick) * 0.05;
  const end = Math.max(merged[merged.length - 1]?.timeMs ?? SERVO_AXIS_MODEL.samplePeriodMs, SERVO_AXIS_MODEL.samplePeriodMs);
  const times = axisTicks(0, end).filter((value) => value <= end);

  const baselineValue = baselineAligned?.sample ? baselineAligned.sample[metric] : undefined;

  function seekFromClientX(el: HTMLDivElement, clientX: number) {
    const { left, width } = el.getBoundingClientRect();
    const plotWidth = Math.max(1, width - 65);
    const ratio = Math.max(0, Math.min(1, (clientX - left - 53) / plotWidth));
    onSeek(nearestSample(samples, ratio * end));
  }

  return (
    <figure className="min-w-0" aria-label={`${title}随时间变化曲线`}>
      <figcaption className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <span aria-hidden="true" className="h-0.5 w-5" style={{ backgroundColor: color }} />
          {title} · {currentLabel}
        </span>
        {baseline && (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-300">
            <span aria-hidden="true" className="w-5 border-t-2 border-dotted" style={{ borderColor: baselineColor }} />
            对照 · {formatRatioBadge(baseline.condition.loadInertiaRatio)}
            {baseline.condition.targetDeg !== targetDeg ? ` (${formatValue(baseline.condition.targetDeg)}°)` : ""}
          </span>
        )}
        {position && (
          <span className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span aria-hidden="true" className="w-5 border-t-2 border-dashed" style={{ borderColor: targetColor }} />
            目标 {formatValue(targetDeg)}°
          </span>
        )}
      </figcaption>
      <div
        className="axis-trace-interactive h-36 min-w-0 cursor-crosshair select-none touch-none sm:h-40"
        tabIndex={0}
        role="slider"
        aria-label={`${title}曲线时间游标，支持指针拖拽与方向键微调`}
        aria-valuemin={samples[0]?.timeMs ?? 0}
        aria-valuemax={samples[samples.length - 1]?.timeMs ?? 0}
        aria-valuenow={cursor.timeMs}
        aria-valuetext={`${formatValue(cursor.timeMs)} 毫秒，${title} ${formatValue(cursor[metric])} ${unit}`}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          draggingRef.current = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          seekFromClientX(event.currentTarget, event.clientX);
        }}
        onPointerMove={(event) => {
          if (!draggingRef.current) return;
          seekFromClientX(event.currentTarget, event.clientX);
        }}
        onPointerUp={(event) => {
          draggingRef.current = false;
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
            event.preventDefault();
            onSeek(Math.max(0, cursorIndex - 1));
          } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
            event.preventDefault();
            onSeek(Math.min(samples.length - 1, cursorIndex + 1));
          } else if (event.key === "Home") {
            event.preventDefault();
            onSeek(0);
          } else if (event.key === "End") {
            event.preventDefault();
            onSeek(samples.length - 1);
          }
        }}
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={merged} margin={{ top: 6, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#2a3444" strokeDasharray="3 4" />
            <XAxis
              type="number"
              dataKey="timeMs"
              domain={[0, end]}
              ticks={times}
              interval="preserveStartEnd"
              height={24}
              stroke="#a1aaba"
              tick={{ fontSize: 10 }}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              type="number"
              width={53}
              domain={[minTick - padding, maxTick + padding]}
              ticks={ticks}
              interval={0}
              tickFormatter={formatValue}
              stroke="#a1aaba"
              tick={{ fontSize: 10 }}
              tickLine={false}
              axisLine={false}
            />
            <ReferenceLine y={0} stroke="#515e6d" />
            {position && <ReferenceLine y={targetDeg} stroke={targetColor} strokeWidth={2.2} strokeDasharray="6 4" />}
            <ReferenceLine x={cursor.timeMs} stroke="#fc945f" strokeDasharray="2 3" />
            {baseline && (
              <Line
                type="linear"
                dataKey={baselineKey}
                stroke={baselineColor}
                strokeWidth={2}
                strokeDasharray="4 3"
                dot={baseline.result.samples.length === 1}
                connectNulls
                isAnimationActive={false}
              />
            )}
            <Line
              type="linear"
              dataKey={metric}
              stroke={color}
              strokeWidth={2.2}
              dot={samples.length === 1}
              connectNulls
              isAnimationActive={false}
            />
            {baseline && baselineValue !== undefined && (
              <ReferenceDot x={cursor.timeMs} y={baselineValue} r={3.5} fill={baselineColor} stroke="#11151d" isFront />
            )}
            <ReferenceDot x={cursor.timeMs} y={cursor[metric]} r={4} fill={color} stroke="#11151d" isFront />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

export default function ServoAxisBench({ workspace, onChange, preferred, onTrialReady }: Props) {
  const saved = workspace.servoAxis;
  const drives = useMemo(() => workspace.packages.filter((pkg) => hasServoRole(pkg, "drive")), [workspace.packages]);
  const motors = useMemo(() => workspace.packages.filter((pkg) => hasServoRole(pkg, "motor")), [workspace.packages]);

  const [draft, setDraft] = useState(() => initialForm(saved, preferred));
  const [runId, setRunId] = useState(0);
  const [runningInfo, setRunningInfo] = useState<string | null>(null);
  const [runError, setRunError] = useState<RunError | null>(null);
  const [currentRun, setCurrentRun] = useState<ServoRunSnapshot | null>(null);
  const [baseline, setBaseline] = useState<ServoRunSnapshot | null>(null);
  const [cursorTimeMs, setCursorTimeMs] = useState<number>(100);
  const [prediction, setPrediction] = useState<PredictionChoice>(null);

  const runSeqRef = useRef(0);
  const scrubId = useId();
  const origin = axisSignature(saved);

  if (draft.origin !== origin) {
    setDraft(initialForm(saved));
  }

  const { driveChoice, motorChoice, angle, load, solver } = draft;
  const missing = solverFor(saved) === "missing" ? saved?.modelRef : undefined;

  function edit(patch: Partial<typeof draft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setRunError(null);
  }

  const requestedMotor = motors.find((pkg) => packageKey(pkg) === motorChoice);
  const savedDrive = drives.find((pkg) => packageKey(pkg) === saved?.driveKey);
  const savedMotor = motors.find((pkg) => packageKey(pkg) === saved?.motorKey);
  const matchingDrive =
    requestedMotor &&
    (savedDrive && isCompatibleServoPair(savedDrive, requestedMotor)
      ? savedDrive
      : drives.find((pkg) => isCompatibleServoPair(pkg, requestedMotor)));
  const drive =
    drives.find((pkg) => packageKey(pkg) === driveChoice) ??
    matchingDrive ??
    savedDrive ??
    drives.find((pkg) => motors.some((candidate) => isCompatibleServoPair(pkg, candidate))) ??
    drives[0];
  const compatible = drive ? motors.filter((pkg) => isCompatibleServoPair(drive, pkg)) : [];
  const motor = requestedMotor ?? compatible.find((pkg) => packageKey(pkg) === saved?.motorKey) ?? compatible[0];
  const driveRatings = drive ? tryResolveServoDriveRatings(drive) : undefined;
  const motorRatings = motor ? tryResolveServoMotorRatings(motor) : undefined;
  const canRun = !!(drive && motor && isCompatibleServoPair(drive, motor));
  const motorOptions = motor && !canRun ? [motor, ...compatible] : compatible;

  const targetDeg = angle.trim() ? Number(angle) : NaN;
  const loadInertiaRatio = load.trim() ? Number(load) : NaN;
  const draftCondition = useMemo<ServoRunCondition | null>(() => {
    if (solver === "missing") return null;
    return buildCondition(drive, motor, targetDeg, loadInertiaRatio, solver);
  }, [drive, motor, targetDeg, loadInertiaRatio, solver]);

  const savedSolver = solverFor(saved);
  const savedBinding = useMemo(() => {
    if (!saved || savedSolver === "missing") return null;
    try {
      if (savedSolver === "modelica") {
        const parameters = bindModelicaServo(workspace);
        return { kind: "modelica" as const, parameters, key: JSON.stringify(parameters) };
      }
      return { kind: "legacy" as const, key: origin };
    } catch (cause) {
      return { kind: "error" as const, error: cause instanceof Error ? cause.message : "伺服轴模型绑定失败" };
    }
  }, [workspace, saved, savedSolver, origin]);

  const activeRunKey = saved && savedBinding && savedBinding.kind !== "error" ? JSON.stringify([origin, savedBinding.key, runId]) : "";

  // Execute solve whenever saved workspace config or explicit runId changes.
  // Race-safe via runSeqRef + AbortController: older responses never overwrite newer runs.
  useEffect(() => {
    if (!saved || !savedBinding) {
      setRunningInfo(null);
      return;
    }
    if (savedBinding.kind === "error") {
      setRunningInfo(null);
      setRunError({ stage: "binding", message: savedBinding.error });
      return;
    }

    const seq = ++runSeqRef.current;
    const controller = new AbortController();
    const condition = buildCondition(savedDrive, savedMotor, saved.targetDeg, saved.loadInertiaRatio, savedBinding.kind);
    const fileTag = savedBinding.kind === "modelica" ? `${MODELICA_SERVO_REF.id}-${MODELICA_SERVO_REF.version}` : "legacy-rigid-axis";
    const filename = `${fileTag}_${savedMotor?.model ?? "servo"}_${saved.targetDeg}deg_Jratio-${saved.loadInertiaRatio}.csv`;

    setRunError(null);
    setRunningInfo(`${condition.motorLabel} · ${formatConditionCompact(condition)}`);

    async function solve() {
      if (savedBinding!.kind === "modelica") {
        const { runModelicaServo } = await import("@/lib/modelica-servo-runtime");
        controller.signal.throwIfAborted();
        const result = await runModelicaServo(savedBinding!.parameters, controller.signal);
        controller.signal.throwIfAborted();
        if (!result.samples.length) throw new Error("Modelica 运行未返回位置和速度采样。");
        if (runSeqRef.current !== seq) return;
        setCurrentRun({ id: activeRunKey, condition, result, filename });
        setRunningInfo(null);
      } else {
        const result = simulateServoAxis(workspace);
        if (controller.signal.aborted || runSeqRef.current !== seq) return;
        if (!result.samples.length) throw new Error("离线求解未返回位置和速度采样。");
        setCurrentRun({ id: activeRunKey, condition, result, filename });
        setRunningInfo(null);
      }
    }

    solve().catch((cause) => {
      if (controller.signal.aborted || runSeqRef.current !== seq) return;
      setRunningInfo(null);
      setRunError({
        stage: "solve",
        message: cause instanceof Error ? cause.message : "伺服轴求解失败，请重试。",
      });
    });

    return () => {
      controller.abort();
    };
  }, [activeRunKey, saved, savedBinding, savedDrive, savedMotor, workspace]);

  const matches = !!(
    saved &&
    solver !== "missing" &&
    solver === savedSolver &&
    drive &&
    motor &&
    saved.driveKey === packageKey(drive) &&
    saved.motorKey === packageKey(motor) &&
    saved.targetDeg === targetDeg &&
    saved.loadInertiaRatio === loadInertiaRatio
  );

  const isRunning = runningInfo !== null;
  const hasMatchingResult = Boolean(matches && currentRun && currentRun.id === activeRunKey && !runError && !isRunning);
  const trialReady = hasMatchingResult;
  useLayoutEffect(() => {
    onTrialReady?.(trialReady);
  }, [trialReady, onTrialReady]);

  const triggerRun = useCallback(() => {
    if (!drive || !motor || !canRun || solver === "missing" || isRunning) return;
    if (!Number.isFinite(targetDeg) || !Number.isFinite(loadInertiaRatio)) {
      setRunError({ stage: "validation", message: "请输入有效的目标角度与负载惯量比数值。" });
      return;
    }
    try {
      const next = assembleServoAxis(workspace, {
        driveKey: packageKey(drive),
        motorKey: packageKey(motor),
        targetDeg,
        loadInertiaRatio,
        ...(solver === "modelica" && { modelRef: MODELICA_SERVO_REF }),
      });
      if (solver === "modelica") {
        try {
          modelicaServoInfo(bindModelicaServo(next));
        } catch (bindErr) {
          setRunError({ stage: "binding", message: bindErr instanceof Error ? bindErr.message : "Modelica 参数绑定失败" });
          return;
        }
      }
      setRunError(null);
      onChange(next);
      setRunId((n) => n + 1);
    } catch (cause) {
      setRunError({ stage: "validation", message: cause instanceof Error ? cause.message : "伺服轴参数校验失败" });
    }
  }, [drive, motor, canRun, solver, isRunning, targetDeg, loadInertiaRatio, workspace, onChange]);

  // Derived display state
  const stateTone: "idle" | "running" | "fresh" | "stale" | "error" = isRunning
    ? "running"
    : runError
      ? "error"
      : !currentRun
        ? "idle"
        : matches && currentRun.id === activeRunKey
          ? "fresh"
          : "stale";

  const stateBadgeText = {
    idle: "等待首次试跑",
    running: `正在求解 · ${runningInfo}`,
    fresh: "结果与当前输入一致",
    stale: "参数已改动 · 当前曲线仍为上次结果，待重跑",
    error: stageLabel(runError?.stage ?? "solve"),
  }[stateTone];

  const pendingDiff = useMemo(() => {
    if (!currentRun || !draftCondition || stateTone !== "stale") return null;
    return describeConditionDiff(currentRun.condition, draftCondition);
  }, [currentRun, draftCondition, stateTone]);

  const compareDiff = useMemo(() => {
    if (!currentRun || !baseline) return null;
    return describeConditionDiff(baseline.condition, currentRun.condition);
  }, [currentRun, baseline]);

  const samples = useMemo(() => currentRun?.result.samples ?? [], [currentRun]);
  const cursorIndex = samples.length ? nearestSample(samples, cursorTimeMs) : 0;
  const cursorSample: ServoSample | undefined = samples[cursorIndex];
  const endSample: ServoSample | undefined = samples[samples.length - 1];
  const peakSpeedIndex = useMemo(() => (samples.length ? findPeakSpeedIndex(samples) : 0), [samples]);

  const baselineAligned = useMemo(() => {
    if (!baseline || !cursorSample) return null;
    return alignBaselineSample(baseline.result.samples, cursorSample.timeMs);
  }, [baseline, cursorSample]);

  const mergedChartData = useMemo(() => {
    if (!samples.length) return [];
    return mergeServoChartSeries(samples, baseline?.result.samples);
  }, [samples, baseline]);

  const positionDelta =
    cursorSample && baselineAligned?.aligned && baselineAligned.sample
      ? cursorSample.positionDeg - baselineAligned.sample.positionDeg
      : null;
  const speedDelta =
    cursorSample && baselineAligned?.aligned && baselineAligned.sample
      ? cursorSample.speedRpm - baselineAligned.sample.speedRpm
      : null;

  const isPinnedCurrent = Boolean(baseline && currentRun && baseline.id === currentRun.id);
  const predictionFeedback = useMemo(() => {
    if (!prediction || positionDelta === null || !compareDiff || compareDiff.items.length === 0) return null;
    const actualLess = positionDelta < -1e-4;
    const actualMore = positionDelta > 1e-4;
    if (!actualLess && !actualMore) return "两组工况在此刻转角基本一致。";
    const matched = (prediction === "less" && actualLess) || (prediction === "more" && actualMore);
    return matched
      ? `预测一致：当前时刻相对对照${actualLess ? "少转了" : "多转了"} ${formatValue(Math.abs(positionDelta))}°。`
      : `实测结果相反：当前时刻相对对照${actualLess ? "少转了" : "多转了"} ${formatValue(Math.abs(positionDelta))}°。`;
  }, [prediction, positionDelta, compareDiff]);

  const activeDrivePkg = drives.find((p) => packageKey(p) === currentRun?.condition.driveKey) ?? drive;
  const activeMotorPkg = motors.find((p) => packageKey(p) === currentRun?.condition.motorKey) ?? motor;
  const isInovanceModel =
    currentRun?.condition.solver === "modelica" &&
    currentRun.condition.motorLabel.includes("MS1H1") &&
    currentRun.condition.driveLabel.includes("SV660");

  function seekIndex(nextIndex: number) {
    const clamped = Math.max(0, Math.min(samples.length - 1, nextIndex));
    const targetSample = samples[clamped];
    if (targetSample) setCursorTimeMs(targetSample.timeMs);
  }

  function exportCurrentCsv() {
    if (!currentRun) return;
    downloadBlob(
      buildSingleServoCsv(currentRun.result.samples, currentRun.condition.targetDeg),
      currentRun.filename,
      "text/csv;charset=utf-8",
    );
  }

  function exportCompareCsv() {
    if (!currentRun || !baseline) return;
    const name = `compare_${baseline.condition.loadInertiaRatio}x_vs_${currentRun.condition.loadInertiaRatio}x_${currentRun.condition.motorLabel}.csv`;
    downloadBlob(buildComparisonServoCsv(currentRun, baseline), name, "text/csv;charset=utf-8");
  }

  return (
    <section className="axis-station" aria-label="伺服单轴工作台">
      <form
        className="surface"
        onSubmit={(event) => {
          event.preventDefault();
          triggerRun();
        }}
      >
        <div className="axis-figure">
          <img src={`${import.meta.env.BASE_URL}studio/pmsm.webp`} alt="" />
        </div>
        <div className="axis-controls space-y-4">
          <div className="space-y-1.5">
            <p className="mono text-[11px] font-medium uppercase tracking-wider text-primary">伺服轴阶跃实验</p>
            <h2 className="leading-snug">负载变重后，100 ms 时转到了哪里？</h2>
            <p className="break-words text-xs leading-5 text-muted-foreground">
              {drive?.model ?? "未选驱动"} / {motor?.model ?? "未选电机"} · 目标 {Number.isFinite(targetDeg) ? `${formatValue(targetDeg)}°` : "待填"} · 惯量比{" "}
              {Number.isFinite(loadInertiaRatio) ? formatRatioBadge(loadInertiaRatio) : "待填"}
            </p>
          </div>

          <div className="space-y-2">
            <span className="field-label">快捷切换负载惯量比</span>
            <div role="group" aria-label="快捷切换负载惯量比" className="grid grid-cols-5 gap-1.5">
              {quickRatios.map((ratio) => {
                const active = Number.isFinite(loadInertiaRatio) && loadInertiaRatio === ratio;
                return (
                  <Button
                    key={ratio}
                    variant={active ? "secondary" : "outline"}
                    size="sm"
                    aria-pressed={active}
                    className="h-8 px-1 text-xs mono aria-pressed:border aria-pressed:border-primary/65 aria-pressed:bg-primary/15 aria-pressed:text-primary"
                    type="button"
                    onClick={() => edit({ load: String(ratio) })}
                  >
                    {ratio === 0 ? "0×" : `${ratio}×`}
                  </Button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
            <label>
              <span className="field-label">目标角度（°）</span>
              <Input
                className="mono"
                type="number"
                required
                min={-3600}
                max={3600}
                step="any"
                value={angle}
                onChange={(event) => edit({ angle: event.target.value })}
              />
            </label>
            <label>
              <span className="field-label">负载与转子惯量比（精确值）</span>
              <Input
                className="mono"
                type="number"
                required
                min={0}
                max={100}
                step="any"
                value={load}
                onChange={(event) => edit({ load: event.target.value })}
              />
            </label>
          </div>

          <p className="text-xs leading-5 text-muted-foreground">
            负载惯量按转子惯量的倍数折算，每次阶跃从静止零位起步。先跑 1× 固定为对照，再切 5× 即可同图对比。
          </p>

          {drive && motor && !canRun && (
            <p role="alert" className="rounded-md border border-amber-400/35 bg-amber-400/10 p-2.5 text-xs text-amber-200">
              请按电机配套表选择驱动器，当前型号组合缺少配套记录。
            </p>
          )}

          {baseline && stateTone === "stale" && (
            <div className="space-y-1.5 rounded-lg border border-primary/25 bg-primary/[0.05] p-2.5 text-xs">
              <p className="font-medium text-foreground">可选预测：这次 100 ms 时会比对照转得？</p>
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="预测本次转角相对对照变化">
                <Button
                  type="button"
                  size="sm"
                  variant={prediction === "less" ? "secondary" : "outline"}
                  aria-pressed={prediction === "less"}
                  className="h-7 text-xs aria-pressed:border-primary aria-pressed:text-primary"
                  onClick={() => setPrediction((prev) => (prev === "less" ? null : "less"))}
                >
                  转得更少
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={prediction === "more" ? "secondary" : "outline"}
                  aria-pressed={prediction === "more"}
                  className="h-7 text-xs aria-pressed:border-primary aria-pressed:text-primary"
                  onClick={() => setPrediction((prev) => (prev === "more" ? null : "more"))}
                >
                  转得更多
                </Button>
              </div>
            </div>
          )}

          <Button type="submit" disabled={!canRun || solver === "missing" || isRunning} className="h-10 w-full">
            {isRunning ? <RefreshCw className="animate-spin" /> : <Play />}
            {isRunning
              ? "正在求解…"
              : stateTone === "stale"
                ? "按当前负载再跑一次"
                : currentRun
                  ? "重新运行阶跃"
                  : "运行阶跃"}
          </Button>

          <details className="border-t pt-3" open={!canRun || solver === "missing"}>
            <summary>驱动器、电机与求解模型</summary>
            <div className="mt-3 space-y-4">
              <div>
                <label className="block">
                  <span className="field-label">伺服驱动器</span>
                  <select
                    aria-label="伺服驱动器"
                    className={selectStyle}
                    value={drive ? packageKey(drive) : ""}
                    disabled={!drives.length}
                    onChange={(event) => {
                      edit({ driveChoice: event.target.value, motorChoice: "" });
                    }}
                  >
                    {!drives.length && <option value="">请先安装驱动器设备包</option>}
                    {drives.map((pkg) => (
                      <option key={packageKey(pkg)} value={packageKey(pkg)}>
                        {pkg.model} · {pkg.revision}
                      </option>
                    ))}
                  </select>
                </label>
                {drive && (
                  <p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">
                    {drive.manufacturer} · {driveRatings ? `额定输出电流 ${formatValue(driveRatings.ratedCurrentA)} A` : "驱动器参数待确认或缺少必填项"}
                    {drive.source.url && (
                      <a className="ml-2 inline-flex items-center gap-1 text-primary hover:underline" href={drive.source.url} target="_blank" rel="noreferrer">
                        驱动器规格表<ExternalLink className="size-3" />
                      </a>
                    )}
                  </p>
                )}
              </div>
              <div>
                <label className="block">
                  <span className="field-label">配套伺服电机</span>
                  <select
                    aria-label="配套伺服电机"
                    className={selectStyle}
                    value={motor ? packageKey(motor) : ""}
                    disabled={!motor}
                    onChange={(event) => edit({ motorChoice: event.target.value })}
                  >
                    {!motor && <option value="">请安装配套表中的电机设备包</option>}
                    {motorOptions.map((pkg) => (
                      <option key={packageKey(pkg)} value={packageKey(pkg)}>
                        {pkg.model} · {pkg.revision}
                      </option>
                    ))}
                  </select>
                </label>
                {motor && (
                  <p className="mt-1.5 text-[11px] leading-5 text-muted-foreground">
                    {motor.manufacturer} ·{" "}
                    {motorRatings ? `额定 ${formatValue(motorRatings.ratedTorqueNm)} N·m / ${formatValue(motorRatings.ratedSpeedRpm)} rpm` : "电机参数待确认或缺少必填项"}
                    {motor.source.url && (
                      <a className="ml-2 inline-flex items-center gap-1 text-primary hover:underline" href={motor.source.url} target="_blank" rel="noreferrer">
                        电机规格表<ExternalLink className="size-3" />
                      </a>
                    )}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <label className="block">
                  <span className="field-label">求解模型</span>
                  <select aria-label="求解模型" className={selectStyle} value={solver} onChange={(event) => edit({ solver: event.target.value as Solver })}>
                    <option value="modelica">Modelica · {modelLabel}</option>
                    <option value="legacy">离线刚性轴（原有算法）</option>
                    {missing && (
                      <option value="missing" disabled>
                        未安装 · {missing.id} {missing.version}
                      </option>
                    )}
                  </select>
                </label>
                {missing && (
                  <p role="alert" className="break-all text-xs leading-5 text-amber-300">
                    此工程引用的求解模型 {missing.id} {missing.version} 尚未安装。请选择可用模型并运行以更新工程。
                  </p>
                )}
              </div>
            </div>
          </details>
        </div>
      </form>

      <div className={`surface axis-readout space-y-3.5 ${!canRun && !currentRun ? "max-lg:order-first" : ""}`}>
        {/* Top Header + Trust Status Pill + Baseline Pin Action */}
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2">
              <Activity className="size-5 shrink-0 text-primary" />
              位置阶跃响应
            </h2>
            {currentRun && (
              <p className="mt-0.5 break-words text-xs text-muted-foreground">
                当前显示曲线：{currentRun.condition.motorLabel} · {formatConditionCompact(currentRun.condition)} · {currentRun.condition.solverLabel}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span role="status" className="axis-status-pill" data-tone={stateTone}>
              {stateTone === "fresh" && <CheckCircle2 className="size-3.5 shrink-0" />}
              {stateTone === "stale" && <Clock className="size-3.5 shrink-0" />}
              {stateTone === "running" && <RefreshCw className="size-3.5 shrink-0 animate-spin" />}
              {stateTone === "error" && <AlertTriangle className="size-3.5 shrink-0" />}
              <span className="truncate">{stateBadgeText}</span>
            </span>
            {currentRun && (
              <Button
                type="button"
                size="sm"
                variant={isPinnedCurrent ? "secondary" : "outline"}
                className="h-8 gap-1.5 text-xs"
                onClick={() => {
                  if (isPinnedCurrent) setBaseline(null);
                  else {
                    setBaseline(currentRun);
                    setPrediction(null);
                  }
                }}
              >
                {isPinnedCurrent ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                {isPinnedCurrent ? "已固定为对照（取消）" : baseline ? "更新为新对照" : "固定为对照"}
              </Button>
            )}
          </div>
        </header>

        {/* Stale Parameter Banner */}
        {stateTone === "stale" && currentRun && draftCondition && (
          <div role="status" className="axis-banner" data-tone="stale">
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium">参数已改动，当前曲线仍为上次结果，待重跑。</p>
              <p className="text-[11px] text-amber-100/85">
                上次：{formatConditionCompact(currentRun.condition)} → 本次待跑：
                {pendingDiff && pendingDiff.items.length > 0 ? pendingDiff.items.join("；") : formatConditionCompact(draftCondition)}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              className="h-8 shrink-0 text-xs"
              disabled={!canRun || solver === "missing" || isRunning}
              onClick={triggerRun}
            >
              <Play className="size-3.5" />按当前参数重跑
            </Button>
          </div>
        )}

        {/* Error Banner (preserves last successful snapshot!) */}
        {runError && (
          <div role="alert" className="axis-banner" data-tone="error">
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium">
                {stageLabel(runError.stage)}：{runError.message}
              </p>
              {currentRun && (
                <p className="text-[11px] text-rose-100/80">
                  已保留上次成功记录（{formatConditionCompact(currentRun.condition)}），修改参数或就地重试即可更新。
                </p>
              )}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 shrink-0 border-rose-400/40 text-xs text-rose-100 hover:bg-rose-500/20"
              disabled={!canRun || solver === "missing" || isRunning}
              onClick={triggerRun}
            >
              <RefreshCw className="size-3.5" />就地重试
            </Button>
          </div>
        )}

        {/* Pinned Baseline Info Bar */}
        {baseline && currentRun && (
          <div className="axis-banner" data-tone="baseline">
            <div className="min-w-0 space-y-0.5">
              <p className="flex flex-wrap items-center gap-1.5 font-medium text-amber-200">
                <GitCompareArrows className="size-3.5 shrink-0" />
                对照基准已锁定：{baseline.condition.motorLabel} · {formatConditionCompact(baseline.condition)}
                <span className="text-[11px] font-normal text-muted-foreground">({baseline.condition.solverLabel})</span>
              </p>
              {compareDiff && compareDiff.items.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">
                  当前曲线与对照工况相同。请在左侧切换惯量比（例如 5×）并点击「按当前负载再跑一次」，即可在同图叠加对比。
                </p>
              ) : compareDiff?.onlyLoadChanged ? (
                <p className="text-[11px] text-emerald-300/90">
                  唯一变化变量：{compareDiff.items[0]}（目标角、设备与求解器完全一致）
                  {predictionFeedback ? ` · ${predictionFeedback}` : ""}
                </p>
              ) : compareDiff && compareDiff.extraChanges.length > 0 ? (
                <p className="text-[11px] text-amber-200/90">
                  注意：除惯量比外，以下条件也发生变化（{compareDiff.extraChanges.join("；")}），差值仅反映两组工况之差。
                </p>
              ) : null}
            </div>
            <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs text-muted-foreground" onClick={() => setBaseline(null)}>
              <PinOff className="size-3.5" />解除对照
            </Button>
          </div>
        )}

        {/* Main Content: Live Response OR Running/Empty State */}
        {currentRun && cursorSample && endSample ? (
          <>
            {/* Primary Readout Strip */}
            <dl
              className="axis-compare-grid"
              data-cols={baseline ? "5" : "4"}
              aria-label="当前采样时刻读数"
            >
              <div>
                <dt>{formatValue(cursorSample.timeMs)} ms 时角位置（本次）</dt>
                <dd style={{ color: positionColor }}>
                  {formatValue(cursorSample.positionDeg)}
                  <small>°</small>
                </dd>
                <p className="axis-subnote">惯量比 {formatRatioBadge(currentRun.condition.loadInertiaRatio)}</p>
              </div>

              {baseline && (
                <div>
                  <dt>{formatValue(cursorSample.timeMs)} ms 时对照位置</dt>
                  <dd style={{ color: baselineColor }}>
                    {baselineAligned?.aligned && baselineAligned.sample ? (
                      <>
                        {formatValue(baselineAligned.sample.positionDeg)}
                        <small>°</small>
                      </>
                    ) : (
                      <span className="text-sm text-amber-300">超出时间窗</span>
                    )}
                  </dd>
                  <p className="axis-subnote">
                    {baselineAligned?.outOfRange
                      ? `对照已于 ${formatValue(baselineAligned.baselineEndMs)} ms 结束`
                      : `对照 ${formatRatioBadge(baseline.condition.loadInertiaRatio)}${baselineAligned && !baselineAligned.exact ? " · 线性插值对齐" : ""}`}
                  </p>
                </div>
              )}

              {baseline && (
                <div>
                  <dt>带符号差值 Δ（本次 − 对照）</dt>
                  <dd>
                    {positionDelta !== null ? (
                      <span className="axis-delta-badge text-base" data-sign={deltaSign(positionDelta)}>
                        {formatSignedDelta(positionDelta, "°")}
                      </span>
                    ) : (
                      <span className="text-sm text-muted-foreground">时间轴未对齐</span>
                    )}
                  </dd>
                  <p className="axis-subnote">
                    {speedDelta !== null ? `转速差 Δ ${formatSignedDelta(speedDelta, " rpm", 1)}` : "当前时刻超出对照范围"}
                  </p>
                </div>
              )}

              <div>
                <dt>目标角与余量</dt>
                <dd>
                  {formatValue(currentRun.condition.targetDeg)}
                  <small>°</small>
                </dd>
                <p className="axis-subnote">距目标余量 {formatValue(currentRun.condition.targetDeg - cursorSample.positionDeg)}°</p>
              </div>

              <div>
                <dt>当前转速</dt>
                <dd style={{ color: speedColor }}>
                  {formatValue(cursorSample.speedRpm)}
                  <small>rpm</small>
                </dd>
                <p className="axis-subnote">
                  {baseline && baselineAligned?.sample
                    ? `对照 ${formatValue(baselineAligned.sample.speedRpm)} rpm`
                    : `峰值 ${formatValue(samples[peakSpeedIndex]?.speedRpm ?? 0)} rpm`}
                </p>
              </div>

              {!baseline && (
                <div>
                  <dt>终点到位判定</dt>
                  <dd className={currentRun.result.settled ? "text-emerald-300" : "text-amber-300"}>
                    <span className="text-base">{currentRun.result.settled ? "已到位" : "未到位"}</span>
                  </dd>
                  <p className="axis-subnote">终点 {formatValue(endSample.timeMs)} ms</p>
                </div>
              )}
            </dl>

            {/* Shared Time Scrubber + Quick Jumps */}
            <div className="axis-scrub">
              <label htmlFor={scrubId} className="text-xs font-medium text-muted-foreground">
                采样时刻
              </label>
              <output htmlFor={scrubId} aria-label="伺服采样读数">
                {formatValue(cursorSample.timeMs)} ms
              </output>
              <input
                id={scrubId}
                type="range"
                min={0}
                max={samples.length - 1}
                step={1}
                value={cursorIndex}
                aria-valuetext={`${cursorSample.timeMs} 毫秒，位置 ${formatValue(cursorSample.positionDeg)} 度，转速 ${formatValue(cursorSample.speedRpm)} 转每分钟`}
                onChange={(event) => seekIndex(event.currentTarget.valueAsNumber)}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                {endSample.timeMs >= 100 && (
                  <Button
                    type="button"
                    size="sm"
                    variant={Math.abs(cursorSample.timeMs - 100) < 0.5 ? "secondary" : "outline"}
                    className="h-7 px-2 text-xs"
                    onClick={() => setCursorTimeMs(100)}
                  >
                    100 ms
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant={cursorIndex === peakSpeedIndex ? "secondary" : "outline"}
                  className="h-7 px-2 text-xs"
                  onClick={() => seekIndex(peakSpeedIndex)}
                >
                  峰值转速
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={cursorIndex === samples.length - 1 ? "secondary" : "outline"}
                  className="h-7 px-2 text-xs"
                  onClick={() => seekIndex(samples.length - 1)}
                >
                  终点
                </Button>
              </div>
            </div>

            {/* Dual-Curve Position & Speed Charts */}
            <div className="axis-chart space-y-3">
              <ServoDualTrace
                merged={mergedChartData}
                samples={samples}
                metric="positionDeg"
                targetDeg={currentRun.condition.targetDeg}
                cursor={cursorSample}
                cursorIndex={cursorIndex}
                currentLabel={formatRatioBadge(currentRun.condition.loadInertiaRatio)}
                baseline={baseline}
                baselineAligned={baselineAligned}
                onSeek={seekIndex}
              />
              <ServoDualTrace
                merged={mergedChartData}
                samples={samples}
                metric="speedRpm"
                targetDeg={currentRun.condition.targetDeg}
                cursor={cursorSample}
                cursorIndex={cursorIndex}
                currentLabel={formatRatioBadge(currentRun.condition.loadInertiaRatio)}
                baseline={baseline}
                baselineAligned={baselineAligned}
                onSeek={seekIndex}
              />
              <p className="pb-1 text-center text-[11px] text-muted-foreground">
                时间（ms） · 支持在曲线上点击或按住拖拽刷选游标，聚焦后可用 ← / → 逐帧微调
              </p>
            </div>

            {/* Footer: Settlement Summary & Export */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                终点 {formatValue(endSample.timeMs)} ms
                <span className={currentRun.result.settled ? "ml-2 font-medium text-emerald-300" : "ml-2 font-medium text-amber-300"}>
                  {currentRun.result.settled ? "已到位" : "观察时间内未到位"}
                </span>
                <span className="ml-2 text-[11px]">
                  （判据：误差 ±{SERVO_AXIS_MODEL.positionToleranceDeg}° 且转速 ±{SERVO_AXIS_MODEL.speedToleranceRpm} rpm 持续 {SERVO_AXIS_MODEL.settleHoldMs} ms）
                </span>
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" type="button" variant="outline" className="h-8 text-xs" onClick={exportCurrentCsv}>
                  <Download className="size-3.5" />导出当前 CSV
                </Button>
                {baseline && (
                  <Button size="sm" type="button" variant="secondary" className="h-8 text-xs" onClick={exportCompareCsv}>
                    <Download className="size-3.5" />导出对照合并 CSV
                  </Button>
                )}
              </div>
            </div>

            {/* Traceable Evidence Drawer ("查看依据") */}
            <details className="axis-evidence">
              <summary>查看依据（器件修订、求解版本、采样溯源与 DASSL 归档参考）</summary>
              <div className="mt-3 space-y-3 leading-5">
                <dl className="grid gap-2.5 rounded-lg border bg-background/50 p-3 sm:grid-cols-2">
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">驱动与电机修订</dt>
                    <dd className="mt-0.5 break-words font-medium text-foreground">
                      {currentRun.condition.driveLabel} ({currentRun.condition.driveRevision}) + {currentRun.condition.motorLabel} ({currentRun.condition.motorRevision})
                    </dd>
                    <div className="mt-1 flex flex-wrap gap-x-3 text-[11px]">
                      {activeDrivePkg?.source.url && (
                        <a className="inline-flex items-center gap-1 text-primary hover:underline" href={activeDrivePkg.source.url} target="_blank" rel="noreferrer">
                          驱动器规格表<ExternalLink className="size-3" />
                        </a>
                      )}
                      {activeMotorPkg?.source.url && (
                        <a className="inline-flex items-center gap-1 text-primary hover:underline" href={activeMotorPkg.source.url} target="_blank" rel="noreferrer">
                          电机规格表<ExternalLink className="size-3" />
                        </a>
                      )}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">初始零位与折算总惯量</dt>
                    <dd className="mono mt-0.5 text-foreground">
                      θ₀ = 0°，ω₀ = 0 rpm · J_total = {formatValue(currentRun.result.inertiaKgM2)} kg·m²
                    </dd>
                    <p className="mt-0.5 text-[11px]">
                      连续转矩 {formatValue(currentRun.result.limits.torqueNm)} N·m · 额定功率 {formatValue(currentRun.result.limits.powerW)} W · 额定转速 {formatValue(currentRun.result.limits.speedRpm)} rpm
                    </p>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">模型与求解器版本</dt>
                    <dd className="mt-0.5 break-words text-foreground">
                      {currentRun.condition.solver === "modelica"
                        ? `${modelLabel} · ${modelicaArtifact.compiler} WebAssembly · RK4 步长 ${modelicaArtifact.integrator.stepUs / 1000} ms · MSL ${MODELICA_SERVO_LIBRARY.uses.Modelica}`
                        : "离线刚性轴模型 (TypeScript)"}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-[11px] text-muted-foreground">当前游标实时采样溯源</dt>
                    <dd className="mono mt-0.5 text-foreground">
                      帧 #{cursorIndex + 1}/{samples.length} · t = {formatValue(cursorSample.timeMs)} ms · θ = {formatValue(cursorSample.positionDeg)}° · ω = {formatValue(cursorSample.speedRpm)} rpm
                    </dd>
                    <p className="mt-0.5 text-[11px]">页面所有主读数 100% 来自本次浏览器实时求解采样，每 {SERVO_AXIS_MODEL.samplePeriodMs} ms 采样并保留终点。</p>
                  </div>
                </dl>

                {/* Strictly separated Native DASSL Reference Archive */}
                <div className="rounded-lg border border-sky-400/25 bg-sky-500/[0.05] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium text-sky-200">
                      OpenModelica 原生 DASSL 参考归档（非当前浏览器采样）
                    </p>
                    <span className="rounded border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-200">
                      {isInovanceModel ? "与当前汇川标准算例同模型" : "仅适用于汇川 SV660N + MS1H1 标准算例"}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                    以下数值取自仓库文档 <code>docs/Modelica伺服轴.md</code> 归档的原生 DASSL 离线求解记录，仅供交叉复核，绝不替代上方实时采样读数：
                  </p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                    {INOVANCE_DASSL_ARCHIVE.map((item) => (
                      <div key={item.label} className="rounded border bg-background/60 px-2.5 py-1.5 text-[11px]">
                        <p className="font-medium text-foreground">{item.label} @ {item.timeMs} ms</p>
                        <p className="mono mt-0.5 text-muted-foreground">
                          {item.positionDeg.toFixed(2)}° · {item.speedRpm.toFixed(2)} rpm
                        </p>
                      </div>
                    ))}
                  </div>
                  <p className="mono mt-2 text-[11px] text-sky-200/90">
                    参考差值（+90° 下 1× → 5× @ 100 ms）：62.24° → 46.92°，Δ ≈ {INOVANCE_DASSL_DELTA_1X_TO_5X_DEG.toFixed(2)}°
                  </p>
                </div>

                <div>
                  <p className="font-medium text-foreground">到位判据与模型假设</p>
                  <p className="mt-1">
                    位置误差在 ±{SERVO_AXIS_MODEL.positionToleranceDeg}° 内、转速在 ±{SERVO_AXIS_MODEL.speedToleranceRpm} rpm 内，连续保持 {SERVO_AXIS_MODEL.settleHoldMs} ms 判为到位；100 ms 读数为瞬态过程位置，不等于最终定位精度。
                  </p>
                  <ul className="ml-4 mt-1.5 list-disc space-y-1">
                    {currentRun.result.assumptions.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>

                {currentRun.condition.solver === "modelica" && (
                  <p className="flex flex-wrap gap-x-4 gap-y-1 border-t pt-2">
                    <a className="inline-flex items-center gap-1 text-primary hover:underline" href={modelSource} download="Gouyuan.mo">
                      <Download className="size-3" />下载 Modelica 源码 (Gouyuan.mo)
                    </a>
                    <a className="inline-flex items-center gap-1 text-primary hover:underline" href={modelGuide} target="_blank" rel="noreferrer">
                      模型与 DASSL 验证说明<ExternalLink className="size-3" />
                    </a>
                  </p>
                )}
              </div>
            </details>
          </>
        ) : isRunning ? (
          <div role="status" className="engineering-grid flex min-h-56 flex-col items-center justify-center gap-2 rounded-md border px-6 py-8 text-center">
            <RefreshCw className="size-6 animate-spin text-primary" />
            <p className="text-sm font-medium text-foreground">正在求解伺服轴阶跃响应…</p>
            <p className="text-xs text-muted-foreground">{runningInfo}</p>
          </div>
        ) : (
          <div className="engineering-grid flex min-h-56 flex-col items-center justify-center gap-3 rounded-md border px-6 py-8 text-center text-sm text-muted-foreground">
            <p className="font-medium text-foreground">等待首次试跑</p>
            <p className="max-w-md text-xs leading-relaxed">
              {canRun
                ? "确认目标角度与负载惯量比后，点击左侧「运行阶跃」查看 100 ms 位置与转速响应，并可固定对照比较负载变化。"
                : "请先导入配套的驱动器和电机，或直接试跑汇川伺服轴标准算例。"}
            </p>
            {!canRun && (
              <div className="flex flex-wrap justify-center gap-2">
                <Button size="sm" variant="outline" asChild>
                  <Link to={studioHref({ view: "resources" })}>
                    <FolderInput className="size-3.5" />导入配套设备
                  </Link>
                </Button>
                <Button size="sm" variant="secondary" asChild>
                  <Link to={studioHref({ view: "workbench", exampleId: "inovance-servo" })}>
                    <Play className="size-3.5" />试跑汇川伺服轴
                  </Link>
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
