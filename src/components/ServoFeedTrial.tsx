import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { Activity, ArrowLeft, Bookmark, ChevronDown, Download, Play, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { SERVO_AXIS_MODEL } from "@contracts/servo-axis";
import motorManifest from "../../public/modelica/runtime/motor-axis.json";
import { Button } from "@/components/ui/button";
import "./FocusedBench.css";
import { nearestSample } from "@/lib/axis-response";
import { downloadBlob } from "@/lib/download";
import { runStandaloneMotorAxis, type MotorAxisSample } from "@/lib/modelica-motor-runtime";
import {
  comparePmsmRunsAtTime,
  describePmsmRunChanges,
  EDU_CNC_X_AXIS_SPEC,
  motorAxisSamplesToCsv,
  NATIVE_DASSL_100MS_BY_TAG,
  pmsmRevisionTag,
  pmsmRunSignature,
  pmsmSelectionSummary,
  pmsmShortLabel,
  resolvePmsmFeedAxis,
  type PmsmPartSelection,
  type PmsmTrialSnapshot,
} from "@/lib/pmsm-feed-journey";

interface ServoFeedTrialProps {
  selection: PmsmPartSelection;
  targetMm: number;
  lastRun: PmsmTrialSnapshot | null;
  baseline: PmsmTrialSnapshot | null;
  workbenchBusy?: boolean;
  onChangeTargetMm: (nextMm: number) => void;
  onRunComplete: (snapshot: PmsmTrialSnapshot) => void;
  onPinBaseline: (snapshot: PmsmTrialSnapshot | null) => void;
  onBack: () => void;
  onOpenWorkbench: () => void;
  onOpenL3: () => void;
}

function fmtSigned(val: number, digits = 3): string {
  const fixed = val.toFixed(digits);
  return val > 0 ? `+${fixed}` : fixed;
}

function StepComparisonChart({
  current,
  baseline,
  cursorTimeMs,
  onCursorTimeChange,
}: {
  current: PmsmTrialSnapshot;
  baseline: PmsmTrialSnapshot | null;
  cursorTimeMs: number;
  onCursorTimeChange: (nextTimeMs: number) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);

  const w = 580;
  const h = 244;
  const padL = 48;
  const padR = 18;
  const padT = 22;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const samples = current.result.samples;
  const curEnd = samples.at(-1)?.timeMs ?? 100;
  const baseEnd = baseline?.result.samples.at(-1)?.timeMs ?? 0;
  const maxTimeMs = Math.max(100, curEnd, baseEnd);

  const allValues = [
    0,
    current.targetMm,
    ...samples.map((s) => s.positionMm),
    ...(baseline ? [baseline.targetMm, ...baseline.result.samples.map((s) => s.positionMm)] : []),
  ];
  let minY = Math.min(...allValues);
  let maxY = Math.max(...allValues);
  if (Math.abs(maxY - minY) < 1e-4) {
    minY -= 1;
    maxY += 1;
  } else {
    const span = maxY - minY;
    minY -= span * 0.08;
    maxY += span * 0.12;
  }

  const toX = (t: number) => padL + (Math.min(maxTimeMs, Math.max(0, t)) / maxTimeMs) * plotW;
  const toY = (v: number) => padT + (1 - (v - minY) / (maxY - minY)) * plotH;

  const polylinePoints = (list: readonly MotorAxisSample[]) =>
    list.map((s) => `${toX(s.timeMs).toFixed(1)},${toY(s.positionMm).toFixed(1)}`).join(" ");

  const curIdx = nearestSample(samples, cursorTimeMs);
  const curSample = samples[curIdx]!;
  const baseSample = baseline
    ? baseline.result.samples[nearestSample(baseline.result.samples, curSample.timeMs)]!
    : null;
  const baseAligned = baseSample && Math.abs(baseSample.timeMs - curSample.timeMs) < 1e-6;

  function scrubFromClientX(clientX: number) {
    const el = svgRef.current;
    if (!el || samples.length === 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const viewX = ((clientX - rect.left) / rect.width) * w;
    const clampedPlotX = Math.max(padL, Math.min(w - padR, viewX));
    const ratio = (clampedPlotX - padL) / plotW;
    const targetTime = Math.max(0, Math.min(curEnd, ratio * maxTimeMs));
    const nextIdx = nearestSample(samples, targetTime);
    const nextSample = samples[nextIdx];
    if (nextSample && nextSample.timeMs !== curSample.timeMs) {
      onCursorTimeChange(nextSample.timeMs);
    }
  }

  function handlePointerDown(e: PointerEvent<SVGSVGElement>) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    draggingRef.current = true;
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events without active capture
    }
    e.currentTarget.focus({ preventScroll: true });
    scrubFromClientX(e.clientX);
  }

  function handlePointerMove(e: PointerEvent<SVGSVGElement>) {
    if (!draggingRef.current) return;
    scrubFromClientX(e.clientX);
  }

  function handlePointerEnd(e: PointerEvent<SVGSVGElement>) {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  }

  function handleKeyDown(e: KeyboardEvent<SVGSVGElement>) {
    if (samples.length === 0) return;
    const step = e.shiftKey ? 5 : 1;
    let nextIdx: number | null = null;
    if (e.key === "ArrowLeft") nextIdx = Math.max(0, curIdx - step);
    else if (e.key === "ArrowRight") nextIdx = Math.min(samples.length - 1, curIdx + step);
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = samples.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      const target = samples[nextIdx];
      if (target) onCursorTimeChange(target.timeMs);
    }
  }

  const xTicks = [0, 100, Math.round(maxTimeMs / 2), Math.round(maxTimeMs)]
    .filter((v, idx, arr) => v >= 0 && v <= maxTimeMs && arr.indexOf(v) === idx)
    .sort((a, b) => a - b);
  const yTicks = [minY + (maxY - minY) * 0.1, 0, current.targetMm]
    .filter((v, idx, arr) => arr.findIndex((o) => Math.abs(o - v) < (maxY - minY) * 0.12) === idx)
    .sort((a, b) => a - b);

  const cursorX = toX(curSample.timeMs);
  const cursorY = toY(curSample.positionMm);
  const calloutW = baseAligned ? 148 : 118;
  const calloutH = baseAligned ? 42 : 28;
  const placeLeft = cursorX + calloutW + 14 > w - padR;
  const calloutX = placeLeft ? Math.max(padL + 4, cursorX - calloutW - 10) : Math.min(w - padR - calloutW - 4, cursorX + 10);
  const calloutY = Math.max(padT + 4, Math.min(h - padB - calloutH - 4, cursorY - calloutH / 2));

  return (
    <figure aria-label="工作台阶跃位置响应曲线" className="min-w-0">
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <i className="inline-block h-0.5 w-4 bg-primary" /> 本次 · {pmsmShortLabel(current.selection)}
        </span>
        {baseline && (
          <span className="inline-flex items-center gap-1.5 text-sky-300">
            <i className="inline-block h-0.5 w-4 border-t-2 border-dotted border-sky-300" /> 对照 ·{" "}
            {pmsmShortLabel(baseline.selection)}
          </span>
        )}
        <span className="ml-auto inline-flex items-center gap-1.5 text-muted-foreground">
          <i className="inline-block w-4 border-t-2 border-dashed border-muted-foreground" /> 目标{" "}
          {current.targetMm > 0 ? `+${current.targetMm}` : current.targetMm} mm
        </span>
      </figcaption>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${w} ${h}`}
        tabIndex={0}
        role="slider"
        aria-label="工作台位置响应曲线游标（支持点击拖动与左右方向键微调）"
        aria-valuemin={0}
        aria-valuemax={curEnd}
        aria-valuenow={curSample.timeMs}
        aria-valuetext={`${curSample.timeMs} 毫秒，工作台位置 ${curSample.positionMm.toFixed(3)} 毫米`}
        style={{ touchAction: "none" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onKeyDown={handleKeyDown}
        className={`focused-trial__chart block h-auto w-full select-none rounded-lg border bg-background outline-none transition-colors focus-visible:border-primary ${
          dragging ? "cursor-grabbing border-primary/80" : "cursor-crosshair"
        }`}
      >
        {/* Interactive Plot Backdrop */}
        <rect x={padL} y={padT} width={plotW} height={plotH} fill="transparent" />

        {/* Horizontal Grid & Y Labels */}
        {yTicks.map((tick) => {
          const y = toY(tick);
          return (
            <g key={tick}>
              <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="#2b3039" strokeWidth="1" />
              <text
                x={padL - 7}
                y={y + 3.5}
                textAnchor="end"
                fill="#acb4c1"
                fontFamily="Consolas, monospace"
                fontSize="10.5"
              >
                {Number(tick.toFixed(1))}
              </text>
            </g>
          );
        })}

        {/* Target Dashed Reference Line */}
        <line
          x1={padL}
          y1={toY(current.targetMm)}
          x2={w - padR}
          y2={toY(current.targetMm)}
          stroke="#abb2bc"
          strokeWidth="1.5"
          strokeDasharray="6 4"
        />

        {/* Pinned Baseline Curve */}
        {baseline && (
          <polyline
            fill="none"
            stroke="#7dd3fc"
            strokeWidth="2"
            strokeDasharray="3 3"
            points={polylinePoints(baseline.result.samples)}
          />
        )}

        {/* Active Feedback Curve */}
        <polyline fill="none" stroke="hsl(var(--primary))" strokeWidth="2.4" points={polylinePoints(samples)} />

        {/* Shared Time Cursor */}
        <line
          x1={cursorX}
          y1={padT}
          x2={cursorX}
          y2={h - padB}
          stroke={dragging ? "hsl(var(--primary))" : "#e9edf3"}
          strokeWidth={dragging ? "1.6" : "1.3"}
          strokeDasharray="3 3"
        />
        <rect
          x={Math.max(padL, Math.min(w - padR - 46, cursorX - 23))}
          y={4}
          width="46"
          height="15"
          rx="4"
          fill="#18202c"
          stroke="#475569"
          strokeWidth="1"
        />
        <text
          x={Math.max(padL + 23, Math.min(w - padR - 23, cursorX))}
          y={14.5}
          textAnchor="middle"
          fill="#f8fafc"
          fontFamily="Consolas, monospace"
          fontSize="9.5"
          fontWeight="600"
        >
          {curSample.timeMs}ms
        </text>

        {baseAligned && baseSample && (
          <circle
            cx={toX(baseSample.timeMs)}
            cy={toY(baseSample.positionMm)}
            r="4"
            fill="#7dd3fc"
            stroke="#0b0d10"
            strokeWidth="1.5"
          />
        )}
        <circle
          cx={cursorX}
          cy={cursorY}
          r={dragging ? "5.5" : "4.5"}
          fill="hsl(var(--primary))"
          stroke="#0b0d10"
          strokeWidth="1.5"
        />

        {/* Oscilloscope Floating Readout */}
        <g pointerEvents="none">
          <rect
            x={calloutX}
            y={calloutY}
            width={calloutW}
            height={calloutH}
            rx="6"
            fill="#0d1117e8"
            stroke="#ffffff2e"
            strokeWidth="1"
          />
          <text
            x={calloutX + 8}
            y={calloutY + 17}
            fill="#f8fafc"
            fontFamily="Consolas, monospace"
            fontSize="10.5"
            fontWeight="600"
          >
            x = {curSample.positionMm.toFixed(3)} mm
          </text>
          {baseAligned && baseSample && (
            <text
              x={calloutX + 8}
              y={calloutY + 33}
              fill="#7dd3fc"
              fontFamily="Consolas, monospace"
              fontSize="10"
            >
              Δ = {fmtSigned(curSample.positionMm - baseSample.positionMm, 3)} mm
            </text>
          )}
        </g>

        {/* X Axis Ticks */}
        {xTicks.map((t) => (
          <g key={t} transform={`translate(${toX(t)} ${h - padB})`}>
            <line y1="0" y2="4" stroke="#535b66" />
            <text
              y="16"
              textAnchor={t === xTicks.at(-1) ? "end" : "middle"}
              fill={t === 100 ? "hsl(var(--primary))" : "#acb4c1"}
              fontFamily="Consolas, monospace"
              fontSize="10.5"
              fontWeight={t === 100 ? "600" : "400"}
            >
              {t} ms
            </text>
          </g>
        ))}
      </svg>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        支持直接在曲线上点击或拖拽定位游标，聚焦曲线后可用 <kbd className="rounded border px-1 font-mono text-[10px]">←</kbd> /{" "}
        <kbd className="rounded border px-1 font-mono text-[10px]">→</kbd> 逐帧微调（按住 Shift 步进 5 帧）。
      </p>
    </figure>
  );
}

export default function ServoFeedTrial({
  selection,
  targetMm,
  lastRun,
  baseline,
  workbenchBusy = false,
  onChangeTargetMm,
  onRunComplete,
  onPinBaseline,
  onBack,
  onOpenWorkbench,
  onOpenL3,
}: ServoFeedTrialProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const sliderId = useId();
  const cursorSliderId = useId();
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  const [busyCfg, setBusyCfg] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [cursorTimeMs, setCursorTimeMs] = useState(100);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    return () => abortRef.current?.abort();
  }, []);

  const resolved = useMemo(() => resolvePmsmFeedAxis(selection, targetMm), [selection, targetMm]);
  const currentSignature = pmsmRunSignature(selection, targetMm);
  const isFreshMatch = lastRun !== null && lastRun.signature === currentSignature;
  const isStale = lastRun !== null && !isFreshMatch;
  const displayedRun = lastRun;

  const endTimeMs = displayedRun?.result.samples.at(-1)?.timeMs ?? 100;
  const activeSample = useMemo(() => {
    if (!displayedRun) return null;
    return displayedRun.result.samples[nearestSample(displayedRun.result.samples, cursorTimeMs)] ?? null;
  }, [displayedRun, cursorTimeMs]);

  const comparison = useMemo(() => {
    if (!baseline || !displayedRun || baseline.signature === displayedRun.signature) return null;
    return comparePmsmRunsAtTime(baseline, displayedRun, cursorTimeMs);
  }, [baseline, displayedRun, cursorTimeMs]);

  const draftVsLastChanges = useMemo(() => {
    if (!lastRun || !isStale) return [];
    return describePmsmRunChanges(lastRun, { selection, targetMm });
  }, [lastRun, isStale, selection, targetMm]);

  async function executeStepRun() {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    const token = ++seqRef.current;
    const snapSelection = selection;
    const snapTargetMm = targetMm;
    const snapParameters = resolved.parameters;
    const snapSig = pmsmRunSignature(snapSelection, snapTargetMm);

    setError("");
    setBusyCfg(`${pmsmShortLabel(snapSelection)} · ${snapTargetMm > 0 ? `+${snapTargetMm}` : snapTargetMm} mm`);

    try {
      const result = await runStandaloneMotorAxis(snapParameters, ac.signal);
      if (ac.signal.aborted || token !== seqRef.current) return;
      onRunComplete({
        signature: snapSig,
        selection: snapSelection,
        targetMm: snapTargetMm,
        parameters: snapParameters,
        result,
      });
      setCursorTimeMs(100);
      setBusyCfg(null);
    } catch (cause) {
      if (ac.signal.aborted || token !== seqRef.current) return;
      setBusyCfg(null);
      setError(cause instanceof Error ? cause.message : "Modelica 进给轴求解失败，请重试。");
    }
  }

  function exportSnapshotCsv(snap: PmsmTrialSnapshot, prefix: string) {
    const csv = motorAxisSamplesToCsv(snap.result.samples, snap.targetMm);
    const tag = pmsmRevisionTag(snap.selection);
    downloadBlob(csv, `${prefix}_EDU40-${tag}_${snap.targetMm}mm.csv`, "text/csv;charset=utf-8");
  }

  const baselinePinnedIsCurrent = baseline !== null && displayedRun !== null && baseline.signature === displayedRun.signature;
  const nativeRef = targetMm === 10 ? NATIVE_DASSL_100MS_BY_TAG[resolved.revisionTag] : undefined;

  return (
    <section aria-labelledby="servo-trial-title" className="focused-scroll">
      <div className="focused-wrap focused-trial-wrap">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 text-sm max-sm:mb-1 max-sm:text-xs">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-10 items-center gap-2 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft size={16} /> 返回电机选件
          </button>
          <div className="flex flex-wrap items-center gap-x-4">
            <button
              type="button"
              onClick={onOpenL3}
              className="inline-flex min-h-10 items-center gap-1.5 text-muted-foreground hover:text-primary"
            >
              L3 机电热与背隙曲线
            </button>
            <button
              type="button"
              disabled={workbenchBusy}
              onClick={onOpenWorkbench}
              className="inline-flex min-h-10 items-center gap-2 text-muted-foreground hover:text-primary disabled:opacity-60"
            >
              <SlidersHorizontal size={15} />{" "}
              {workbenchBusy ? "正在装入 CNC-A…" : "进入 CNC-A 专业工作台"}
            </button>
          </div>
        </div>

        <div className="focused-bench focused-trial">
          <div className="focused-trial__grid">
            {/* Left Column: Question, Single Target Control, Run/Pin Actions, and 100 ms Readout */}
            <div className="focused-trial__controls">
              <div>
                <p className="focused-bench__kicker">
                  进给轴阶跃实验 · 100 ms 响应对照
                </p>
                <h2
                  id="servo-trial-title"
                  ref={heading}
                  tabIndex={-1}
                >
                  换了内部零件，<span className="whitespace-nowrap">100 ms 时</span>滑台走到了哪里？
                </h2>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  当前装机：<strong className="inline-block font-semibold text-foreground">{pmsmSelectionSummary(selection)}</strong>
                  <span className="block">驱动 {EDU_CNC_X_AXIS_SPEC.leadMmPerRev} mm/rev 丝杠与 {EDU_CNC_X_AXIS_SPEC.tableMassKg} kg 滑台。</span>
                </p>
              </div>

              {/* Target Displacement Slider */}
              <div>
                <label htmlFor={sliderId} className="flex items-baseline justify-between gap-2 text-sm font-medium">
                  工作台目标位移{" "}
                  <span className="mono text-2xl font-semibold text-primary">
                    {targetMm > 0 ? `+${targetMm}` : targetMm} <small>mm</small>
                  </span>
                </label>
                <input
                  id={sliderId}
                  type="range"
                  className="focused-slider"
                  style={{ "--fill": `${(targetMm + 10) * 5}%` } as CSSProperties}
                  min={-10}
                  max={10}
                  step={5}
                  value={targetMm}
                  disabled={Boolean(busyCfg)}
                  aria-valuetext={`${targetMm} 毫米`}
                  onChange={(e) => onChangeTargetMm(Number(e.target.value))}
                />
                <div className="mono flex justify-between text-xs text-muted-foreground" aria-hidden="true">
                  <span>-10 mm</span>
                  <span>0</span>
                  <span>+10 mm</span>
                </div>
              </div>

              {error && (
                <div role="alert" className="space-y-2 rounded-md border border-amber-400/35 bg-amber-500/10 p-3 text-sm text-amber-200">
                  <p>{error}</p>
                  <Button size="sm" variant="outline" onClick={() => void executeStepRun()}>
                    <RotateCcw size={14} /> 重试求解
                  </Button>
                </div>
              )}

              {/* Primary Run + Pin Baseline Controls */}
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  size="lg"
                  className="min-h-11"
                  disabled={Boolean(busyCfg)}
                  onClick={() => void executeStepRun()}
                >
                  <Play size={15} />
                  {busyCfg
                    ? `正在求解 ${busyCfg}…`
                    : isStale
                      ? "按当前装机再跑一次"
                      : displayedRun
                        ? "重新运行阶跃"
                        : "运行阶跃"}
                </Button>

                {displayedRun && !isStale && !baselinePinnedIsCurrent && (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => onPinBaseline(displayedRun)}
                  >
                    <Bookmark size={15} /> {baseline ? "更新为对照基准" : "固定为对照"}
                  </Button>
                )}

                {baseline && (
                  <button
                    type="button"
                    onClick={() => onPinBaseline(null)}
                    className="inline-flex min-h-9 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <X size={13} /> 取消对照
                  </button>
                )}
              </div>

              {baselinePinnedIsCurrent && !isStale && (
                <p className="rounded-md border bg-muted px-3 py-2 text-xs leading-relaxed text-foreground">
                  已固定「{pmsmShortLabel(baseline.selection)} ·{" "}
                  {baseline.targetMm > 0 ? `+${baseline.targetMm}` : baseline.targetMm} mm」为对照基准。可点击左上角
                  <button type="button" onClick={onBack} className="mx-1 font-semibold text-primary underline">
                    返回电机选件
                  </button>
                  更换转子或轴承后再跑一次。
                </p>
              )}

              {/* Trustworthy Primary Readout & Baseline Comparison */}
              <div role="status" className="border-t pt-4">
                {!displayedRun || !activeSample ? (
                  <>
                    <p className="text-xs text-muted-foreground">100 ms 时的工作台位置（目标 {targetMm > 0 ? `+${targetMm}` : targetMm} mm）</p>
                    <p className="mt-1 text-base font-medium text-foreground">等待首次试跑</p>
                  </>
                ) : (
                  <>
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-muted-foreground">
                      <span>
                        {isStale ? "上次试跑" : "本次读数"}（{pmsmShortLabel(displayedRun.selection)} · 目标{" "}
                        {displayedRun.targetMm > 0 ? `+${displayedRun.targetMm}` : displayedRun.targetMm} mm）
                      </span>
                      <span className={displayedRun.result.settled ? "text-emerald-300" : "text-amber-300"}>
                        {displayedRun.result.settled ? `${endTimeMs} ms 到位` : "观察窗内未到位"}
                      </span>
                    </div>

                    <p className="mt-1.5 text-xs text-muted-foreground">{activeSample.timeMs} ms 时的工作台位置</p>
                    <p className="mono mt-1 text-3xl font-semibold text-foreground">
                      {activeSample.positionMm.toFixed(3)} mm
                    </p>

                    {comparison && (
                      <div className="mt-3 space-y-1 rounded-md border bg-background/65 p-3 text-xs">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-sky-300">
                            对照（{pmsmShortLabel(baseline!.selection)} ·{" "}
                            {comparison.baseSample.timeMs} ms）
                          </span>
                          <span className="mono font-medium text-sky-200">
                            {comparison.baseSample.positionMm.toFixed(3)} mm
                          </span>
                        </div>
                        {comparison.aligned ? (
                          <div className="flex flex-wrap items-baseline justify-between gap-2 border-t pt-1.5">
                            <span className="font-medium text-foreground">同一时刻位置差（本次 − 对照）</span>
                            <span className="mono text-sm font-semibold text-primary">
                              {fmtSigned(comparison.deltaPositionMm, 3)} mm（转角 {fmtSigned(comparison.deltaAngleDeg, 1)}°）
                            </span>
                          </div>
                        ) : (
                          <p className="pt-1 text-muted-foreground">
                            对照工况在 {comparison.baseSample.timeMs} ms 已结束到位，两曲线观测时长不同，故分别列出读数。
                          </p>
                        )}
                        <p className="pt-0.5 text-[11px] text-muted-foreground">
                          {comparison.changes.length === 1
                            ? `唯一改变变量：${comparison.changes[0]}`
                            : comparison.changes.length > 1
                              ? `变更条件：${comparison.changes.join("；")}`
                              : "两次试跑使用了相同的选件与目标指令"}
                        </p>
                      </div>
                    )}

                    {isStale && (
                      <p className="mt-2.5 text-xs leading-relaxed text-amber-200">
                        输入已更改（{draftVsLastChanges.join("；")}），待试跑。上方保留上次已完成记录，点击「按当前装机再跑一次」更新。
                      </p>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Right Column: Curve Canvas, Time Cursor & Synchronous Micro/Macro Channels */}
            <div className="focused-trial__view">
              {displayedRun && activeSample ? (
                <>
                  <StepComparisonChart
                    current={displayedRun}
                    baseline={baseline && baseline.signature !== displayedRun.signature ? baseline : null}
                    cursorTimeMs={cursorTimeMs}
                    onCursorTimeChange={setCursorTimeMs}
                  />

                  {/* Shared Time Cursor Control */}
                  <div className="rounded-lg border bg-card p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <label htmlFor={cursorSliderId} className="font-medium text-foreground">
                        采样游标时刻
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeSample.timeMs !== 100 && endTimeMs >= 100 && (
                          <button
                            type="button"
                            onClick={() => setCursorTimeMs(100)}
                            className="rounded border border-input px-2 py-0.5 text-[11px] text-primary hover:bg-accent"
                          >
                            100 ms
                          </button>
                        )}
                        {activeSample.timeMs !== endTimeMs && (
                          <button
                            type="button"
                            onClick={() => setCursorTimeMs(endTimeMs)}
                            className="rounded border border-input px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
                          >
                            终点 {endTimeMs} ms
                          </button>
                        )}
                        <output htmlFor={cursorSliderId} className="mono ml-1 font-semibold text-primary">
                          {activeSample.timeMs} ms
                        </output>
                      </div>
                    </div>
                    <input
                      id={cursorSliderId}
                      type="range"
                      min={0}
                      max={endTimeMs}
                      step={SERVO_AXIS_MODEL.samplePeriodMs}
                      value={activeSample.timeMs}
                      aria-valuetext={`${activeSample.timeMs} 毫秒`}
                      onChange={(e) => setCursorTimeMs(Number(e.target.value))}
                      className="focused-slider mt-2"
                      style={{ "--fill": `${endTimeMs ? activeSample.timeMs / endTimeMs * 100 : 0}%` } as CSSProperties}
                    />

                    {/* Synchronized Micro ↔ Macro Channels at Cursor */}
                    <dl className="mt-2.5 grid grid-cols-2 gap-2 border-t pt-2.5 text-xs sm:grid-cols-4">
                      <div>
                        <dt className="text-muted-foreground">进给速度</dt>
                        <dd className="mono mt-0.5 font-medium text-foreground">
                          {activeSample.velocityMmS.toFixed(2)} mm/s
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">电机转角 / 转速</dt>
                        <dd className="mono mt-0.5 font-medium text-foreground">
                          {activeSample.angleDeg.toFixed(1)}° · {activeSample.speedRpm.toFixed(0)} rpm
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">q 轴电流</dt>
                        <dd className="mono mt-0.5 font-medium text-foreground">
                          {fmtSigned(activeSample.currentA, 3)} A
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">电磁转矩</dt>
                        <dd className="mono mt-0.5 font-medium text-foreground">
                          {fmtSigned(activeSample.motorTorqueNm, 4)} N·m
                        </dd>
                      </div>
                    </dl>
                  </div>

                  {/* CSV Export Bar */}
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {baseline && baseline.signature !== displayedRun.signature && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-xs text-sky-300 hover:text-sky-200"
                        onClick={() => exportSnapshotCsv(baseline, "baseline")}
                      >
                        <Download size={14} /> 导出对照 CSV
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="text-xs"
                      onClick={() => exportSnapshotCsv(displayedRun, "run")}
                    >
                      <Download size={14} /> 导出本次响应 CSV
                    </Button>
                  </div>
                </>
              ) : (
                <div className="engineering-grid grid min-h-56 place-items-center rounded-xl border p-5 text-center text-sm text-muted-foreground">
                  <div className="max-w-sm space-y-3">
                    <Activity aria-hidden="true" className="mx-auto size-10 text-primary" strokeWidth={1.4} />
                    <p className="font-medium text-foreground">
                      {busyCfg ? `正在运行 OpenModelica WASM（${busyCfg}）…` : "点击「运行阶跃」生成滑台与电机响应"}
                    </p>
                    <p className="text-xs leading-relaxed">
                      求解完成后，游标默认落在 100 ms，可将该次曲线固定为对照，再更换定子、转子或轴承观察同一时刻的差值。
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bottom Evidence & Native DASSL Reference Drawer */}
          <details className="focused-bench__details">
            <summary>
              <SlidersHorizontal size={14} /> 查看工况、微观参数来源与原生 DASSL 参考依据{" "}
              <ChevronDown size={14} />
            </summary>
            <div className="focused-bench__evidence">
              <div className="space-y-1.5">
                <p className="font-semibold text-foreground">当前装机与求解器配置</p>
                <p>
                  电机修订：<code>{resolved.motorPackage.model} @ {resolved.revisionTag}</code>（定子{" "}
                  <code>{selection.stator}</code>、转子 <code>{selection.rotor}</code>、轴承 <code>{selection.bearing} × 2</code>）。
                </p>
                <p>
                  轴与控制工况：水平刚性无损丝杠 {EDU_CNC_X_AXIS_SPEC.leadMmPerRev} mm/rev（10 mm 对应电机旋转 720°），移动质量{" "}
                  {EDU_CNC_X_AXIS_SPEC.tableMassKg} kg；初始零位、静止、零电流；q 轴电压上限{" "}
                  {EDU_CNC_X_AXIS_SPEC.driveVoltageLimitV} V、电流上限 {EDU_CNC_X_AXIS_SPEC.driveCurrentLimitA} A。
                </p>
                <p>
                  求解模型：<code>GouyuanMotor.CncFeedAxis 1.0.0</code>（{motorManifest.compiler} 编译 WASM，基本步长{" "}
                  {motorManifest.integrator.stepUs / 1000} ms RK4，每 {SERVO_AXIS_MODEL.samplePeriodMs} ms 记录一帧；转角误差{" "}
                  ±{SERVO_AXIS_MODEL.positionToleranceDeg}° 且转速 ±{SERVO_AXIS_MODEL.speedToleranceRpm} rpm 连续保持{" "}
                  {SERVO_AXIS_MODEL.settleHoldMs} ms 判为到位）。
                </p>
              </div>
              <div className="space-y-1.5">
                <p className="font-semibold text-foreground">OpenModelica 1.27.2 原生 DASSL 参考值（+10 mm · 100 ms）</p>
                <p>
                  页面主读数全部实时取自本次浏览器 WASM 采样（可由导出的 CSV <code>time_ms=100</code> 行直接核对）。仓库归档的原生 DASSL
                  参考解如下：
                </p>
                <ul className="mono space-y-0.5 text-[11px] text-foreground">
                  <li>STD-STD-STD（标准组合）：6.41533 mm · 44.19 mm/s · -0.00226 N·m</li>
                  <li>HL-STD-STD（12 mH 定子）：6.42293 mm · 44.13 mm/s · -0.00234 N·m</li>
                  <li>STD-HI-STD（重惯量转子）：5.68742 mm · 61.06 mm/s · -0.01775 N·m</li>
                  <li>STD-STD-HI（高阻尼轴承）：5.47480 mm · 40.77 mm/s · +0.02622 N·m</li>
                </ul>
                {nativeRef && (
                  <p className="text-[11px] text-primary">
                    当前选件（{resolved.revisionTag}）在 +10 mm 下的原生 100 ms 归档参考值为 {nativeRef.positionMm.toFixed(5)} mm。
                  </p>
                )}
              </div>
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}
