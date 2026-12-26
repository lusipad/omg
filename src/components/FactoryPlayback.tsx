import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Crosshair, Download, Pause, Pin, PinOff, Play, SlidersHorizontal } from "lucide-react";
import type { FactoryLayout } from "@contracts/factory";
import { factoryTimelineCsv, type FactoryOperation, type FactoryRunResult } from "@/lib/factory-runtime";
import { equipmentPhases, factoryFrame, indexFactoryRun, partPhases, type FactoryTimeline } from "@/lib/factory-playback";
import { downloadBlob } from "@/lib/download";
import FactoryScene from "./FactoryScene";
import { Button } from "./ui/button";

export type FactoryBaseline = {
  label: string;
  batchSignature: string;
  layout: FactoryLayout;
  result: FactoryRunResult;
};

function factoryBatchSignature(layout: FactoryLayout) {
  return JSON.stringify(
    layout.lines.map(l => [l.id, l.batch.quantity, l.batch.releaseIntervalS, l.stages.map(s => s.id)])
  );
}

type Props = {
  layout: FactoryLayout;
  result: FactoryRunResult;
  active?: boolean;
  onEditResource?: (id: string) => void;
  onOpenStructure?: (id: string) => void;
  selectedId: string;
  onSelect: (id: string) => void;
  onOpenMotor?: (id: string) => void;
  motorResourceIds?: readonly string[];
  onOpenContour?: (id: string) => void;
  contourResourceIds?: readonly string[];
  baseline?: FactoryBaseline | null;
  onPinBaseline?: (baseline: FactoryBaseline) => void;
  onClearBaseline?: () => void;
};

const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2, useGrouping: false });
const pctNum = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1, useGrouping: false });
const seconds = (t: number) => number.format(t) + " s";
const signedDelta = (delta: number, unit: string) => {
  if (Math.abs(delta) < 0.005) return `0 ${unit}`;
  return `${delta > 0 ? "+" : "−"}${number.format(Math.abs(delta))} ${unit}`;
};
const signedPct = (deltaPct: number) => {
  if (Math.abs(deltaPct) < 0.05) return "0.0%";
  return `${deltaPct > 0 ? "+" : "−"}${pctNum.format(Math.abs(deltaPct))}%`;
};
const selectClass = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm";
const titles = { handle: "上下料工位", machine: "数控机床", conveyor: "输送带", mobile: "移动机器人" };

function totalWaitTimeS(res: FactoryRunResult) {
  let total = 0;
  for (const op of res.operations) {
    total += Math.max(0, op.pickupStartS - op.readyS);
  }
  return total;
}

function ResourceTimeline({
  timeline,
  time,
  selected,
  onSelect,
  onSeek,
}: {
  timeline: FactoryTimeline;
  time: number;
  selected: string;
  onSelect: (id: string) => void;
  onSeek: (t: number) => void;
}) {
  const total = timeline.result.makespanS;
  const percent = (v: number) => (total ? (100 * v) / total : 0) + "%";
  const draggingId = useRef<string | null>(null);

  function scrub(e: PointerEvent<HTMLButtonElement>, resourceId: string) {
    onSelect(resourceId);
    const b = e.currentTarget.getBoundingClientRect();
    if (b.width) onSeek(Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * total);
  }

  function band(start: number, end: number, color: string, key: string) {
    if (end <= start) return null;
    return (
      <span
        key={key}
        className="pointer-events-none absolute inset-y-1 rounded-[1px]"
        style={{ left: percent(start), width: percent(end - start), backgroundColor: color }}
      />
    );
  }
  return (
    <details className="min-w-0 rounded-md border bg-background/35 px-3 py-2.5" open>
      <summary className="cursor-pointer text-sm font-medium">设备占用时间线</summary>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <i className="h-2 w-3 bg-[#6eaee5]" />
          加工或搬运
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="h-2 w-3 bg-[#dbac61]" />
          预占等料
        </span>
        <span className="sm:ml-auto">点击或拖拽时间条同步定位时刻与工位</span>
      </div>
      <div className="mt-2 space-y-1" aria-label="各设备的作业区间">
        {timeline.result.resources.map(resource => {
          const intervals = timeline.byResource.get(resource.id)!;
          return (
            <div key={resource.id} className="grid grid-cols-[minmax(5rem,.27fr)_1fr] items-center gap-2">
              <button
                type="button"
                aria-pressed={resource.id === selected}
                onClick={() => onSelect(resource.id)}
                title={resource.name}
                className={`truncate text-left text-xs ${resource.id === selected ? "font-medium text-primary" : "text-muted-foreground"}`}
              >
                {resource.name}
              </button>
              <button
                type="button"
                aria-label={resource.name + "作业时间线"}
                className={`relative block h-6 min-w-0 cursor-crosshair touch-none select-none overflow-hidden rounded bg-muted/75 hover:bg-muted ${
                  resource.id === selected ? "ring-1 ring-primary/60" : ""
                }`}
                onPointerDown={e => {
                  draggingId.current = resource.id;
                  try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
                  scrub(e, resource.id);
                }}
                onPointerMove={e => {
                  if (draggingId.current === resource.id) scrub(e, resource.id);
                }}
                onPointerUp={e => {
                  draggingId.current = null;
                  try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* noop */ }
                }}
                onPointerCancel={() => { draggingId.current = null; }}
              >
                {intervals.map(op =>
                  op.carrierId === resource.id
                    ? band(op.dispatchS, op.serviceStartS, "#6eaee5", op.jobId + ":" + op.stageId)
                    : [
                        band(op.dispatchS, op.serviceStartS, "#dbac61", op.jobId + ":" + op.stageId + ":reserve"),
                        band(op.serviceStartS, op.finishS, "#6eaee5", op.jobId + ":" + op.stageId + ":work"),
                      ]
                )}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 w-[2px] bg-primary"
                  style={{ left: `clamp(0px, ${percent(time)}, calc(100% - 1px))` }}
                />
              </button>
            </div>
          );
        })}
      </div>
      <div className="mt-1 grid grid-cols-[minmax(5rem,.27fr)_1fr] gap-2 text-[10px] text-muted-foreground">
        <span />
        <div className="flex justify-between">
          <span>0 s</span>
          <span>{seconds(total)}</span>
        </div>
      </div>
    </details>
  );
}

function Playback({
  layout,
  result,
  active = true,
  selectedId,
  onSelect: select,
  onEditResource,
  onOpenStructure,
  onOpenMotor,
  motorResourceIds,
  onOpenContour,
  contourResourceIds,
  baseline: externalBaseline,
  onPinBaseline,
  onClearBaseline,
}: Props) {
  const timeline = useMemo(() => indexFactoryRun(result), [result]),
    slider = useId();
  const [localBaseline, setLocalBaseline] = useState<FactoryBaseline | null>(null);
  const baseline = externalBaseline !== undefined ? externalBaseline : localBaseline;

  const sliderEnd = useMemo(() => {
    // Range controls can round a fractional maximum differently from JavaScript. Detect their final thumb position.
    const input = document.createElement("input");
    input.type = "range";
    input.step = "any";
    input.max = String(result.makespanS);
    input.value = input.max;
    return input.valueAsNumber;
  }, [result.makespanS]);
  const [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [speed, setSpeed] = useState(1);
  const timeRef = useRef(0);
  const [jobId, setJob] = useState(result.jobs[0].id);
  const frame = useMemo(() => factoryFrame(timeline, time), [time, timeline]);
  const resource = result.resources.find(item => item.id === selectedId) ?? result.resources[0];
  const pose = frame.equipment.get(resource.id)!;
  const part = frame.parts.find(item => item.id === jobId) ?? frame.parts[0];
  const stageName = (op: FactoryOperation) =>
    layout.lines.find(l => l.id === op.lineId)?.stages.find(s => s.id === op.stageId)?.name ?? op.stageId;
  const lineName = (id: string) => layout.lines.find(l => l.id === id)?.name ?? id;
  const deviceName = (id?: string) => result.resources.find(r => r.id === id)?.name ?? "";
  const scheduled = timeline.byResource.get(resource.id)!;
  const next = scheduled.find(op => op.dispatchS > time);
  const lines = layout.lines.filter(line =>
    line.stages.some(s => s.stations.includes(resource.id) || s.carriers.includes(resource.id))
  );
  const utilization = result.makespanS ? resource.busyS / result.makespanS : 0;

  const currentWaitTotal = useMemo(() => totalWaitTimeS(result), [result]);
  const currentThroughputPerMin = result.makespanS > 0 ? (result.jobs.length / result.makespanS) * 60 : 0;

  const blockedEvents = useMemo(() => {
    const events: Array<{
      id: string;
      op: FactoryOperation;
      waitS: number;
      focusTimeS: number;
      blockerJobId?: string;
      blockerCarrierJobId?: string;
    }> = [];
    for (const op of result.operations) {
      const waitS = Math.max(0, op.pickupStartS - op.readyS);
      if (waitS <= 1e-6) continue;
      const focusTimeS = op.readyS + Math.min(0.05, waitS / 2);
      const stationOps = timeline.byResource.get(op.stationId) ?? [];
      const blocker = stationOps.find(
        other => other.jobId !== op.jobId && other.stationId === op.stationId && other.dispatchS <= focusTimeS && other.finishS > focusTimeS
      );
      const carrierOps = op.carrierId ? timeline.byResource.get(op.carrierId) ?? [] : [];
      const carrierBlocker = carrierOps.find(
        other => other.jobId !== op.jobId && other.carrierId === op.carrierId && other.dispatchS <= focusTimeS && other.serviceStartS > focusTimeS
      );
      events.push({
        id: `${op.jobId}:${op.stageId}`,
        op,
        waitS,
        focusTimeS,
        blockerJobId: blocker?.jobId,
        blockerCarrierJobId: carrierBlocker?.jobId,
      });
    }
    events.sort((a, b) => b.waitS - a.waitS || a.op.readyS - b.op.readyS);
    return events;
  }, [result.operations, timeline.byResource]);

  const stationQueueNow = frame.parts.filter(
    p => p.phase === "waiting" && p.operation?.stationId === resource.id
  );

  const baselineComparison = useMemo(() => {
    if (!baseline) return null;
    const isSameRun = baseline.result === result;
    const sameBatch = baseline.batchSignature === factoryBatchSignature(layout);
    const baseMakespan = baseline.result.makespanS;
    const deltaMakespanS = result.makespanS - baseMakespan;
    const deltaMakespanPct = baseMakespan > 0 ? (deltaMakespanS / baseMakespan) * 100 : 0;

    const baseWaitS = totalWaitTimeS(baseline.result);
    const deltaWaitS = currentWaitTotal - baseWaitS;

    const baseThroughput = baseMakespan > 0 ? (baseline.result.jobs.length / baseMakespan) * 60 : 0;
    const deltaThroughput = currentThroughputPerMin - baseThroughput;

    const baseLayoutRes = new Map(baseline.layout.resources.map(r => [r.id, r]));
    const currLayoutRes = new Map(layout.resources.map(r => [r.id, r]));
    const baseRunRes = new Map(baseline.result.resources.map(r => [r.id, r]));

    const changedResources: string[] = [];
    let maxUtilId = "";
    let maxUtil = -1;
    const rows = result.resources.map(r => {
      const currUtil = result.makespanS ? (r.busyS / result.makespanS) * 100 : 0;
      if (currUtil > maxUtil) { maxUtil = currUtil; maxUtilId = r.id; }
      const prevRun = baseRunRes.get(r.id);
      const prevUtil = prevRun && baseMakespan ? (prevRun.busyS / baseMakespan) * 100 : undefined;
      const prevCfg = baseLayoutRes.get(r.id);
      const currCfg = currLayoutRes.get(r.id);
      const modified =
        !prevCfg ||
        prevCfg.packageKey !== currCfg?.packageKey ||
        JSON.stringify(prevCfg.parameters ?? {}) !== JSON.stringify(currCfg?.parameters ?? {});
      if (modified && !isSameRun) changedResources.push(r.name);
      return {
        id: r.id,
        name: r.name,
        role: r.role,
        prevUtil,
        currUtil,
        deltaUtil: prevUtil !== undefined ? currUtil - prevUtil : undefined,
        modified,
      };
    });

    return {
      isSameRun,
      sameBatch,
      baseMakespan,
      deltaMakespanS,
      deltaMakespanPct,
      baseWaitS,
      deltaWaitS,
      baseThroughput,
      deltaThroughput,
      changedResources,
      maxUtilId,
      rows,
    };
  }, [baseline, result, layout, currentWaitTotal, currentThroughputPerMin]);

  function pinCurrentBaseline() {
    const nextBaseline: FactoryBaseline = {
      label: `${layout.name || "当前工厂"} · ${result.jobs.length} 件`,
      batchSignature: factoryBatchSignature(layout),
      layout,
      result,
    };
    if (onPinBaseline) onPinBaseline(nextBaseline);
    else setLocalBaseline(nextBaseline);
  }

  function clearCurrentBaseline() {
    if (onClearBaseline) onClearBaseline();
    else setLocalBaseline(null);
  }

  function seek(t: number) {
    const clamped = Math.max(0, Math.min(result.makespanS, t));
    setPlaying(false);
    setTime(clamped);
    timeRef.current = clamped;
  }
  function stepEvent(forward: boolean) {
    const times = timeline.events;
    if (forward) {
      seek(times.find(s => s > time) ?? result.makespanS);
      return;
    }
    for (let i = times.length - 1; i >= 0; i--)
      if (times[i] < time) {
        seek(times[i]);
        return;
      }
    seek(0);
  }
  function togglePlay() {
    if (playing) setPlaying(false);
    else {
      if (time >= result.makespanS) {
        timeRef.current = 0;
        setTime(0);
      }
      setPlaying(true);
    }
  }
  function handleKeyDown(e: KeyboardEvent<HTMLElement>) {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.code === "Space" || e.key === " ") {
      if (tag === "BUTTON" || (tag === "INPUT" && (e.target as HTMLInputElement).type !== "range")) return;
      e.preventDefault();
      togglePlay();
      return;
    }
    if (tag === "INPUT" && (e.target as HTMLInputElement).type !== "range") return;
    if (e.key === "ArrowLeft") { e.preventDefault(); stepEvent(false); }
    else if (e.key === "ArrowRight") { e.preventDefault(); stepEvent(true); }
    else if (e.key === "Home") { e.preventDefault(); seek(0); }
    else if (e.key === "End") { e.preventDefault(); seek(result.makespanS); }
  }

  useEffect(() => {
    if (!active || !playing) return;
    let raf = 0,
      lastPaint = -Infinity;
    const origin = performance.now(),
      start = timeRef.current;
    function tick(now: number) {
      const current = Math.min(result.makespanS, start + ((now - origin) / 1000) * speed);
      if (current >= result.makespanS || now - lastPaint >= 65) {
        lastPaint = now;
        timeRef.current = current;
        setTime(current);
      }
      if (current >= result.makespanS) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, playing, result.makespanS, speed]);

  return (
    <section
      aria-label="工厂运行回放"
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="min-w-0 space-y-3 focus-visible:outline-none"
    >
      <header className="surface flex flex-wrap items-center justify-between gap-2 px-3 py-3 sm:px-5">
        <h3 className="sr-only">工厂运行回放</h3>
        <dl className="grid min-w-0 flex-1 grid-cols-2 gap-y-2 sm:grid-cols-4">
          {[
            ["已完工", `${frame.completed} / ${result.jobs.length}`],
            ["在制工件", frame.wip],
            ["等待工件", frame.waiting],
            ["整批用时", seconds(result.makespanS)],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0 sm:border-l sm:px-4 sm:first:border-0 sm:first:pl-0">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd aria-label={String(label)} className="mt-1 flex flex-wrap items-baseline gap-1.5 text-sm font-semibold tabular-nums sm:text-xl">
                <span>{value}</span>
                {label === "整批用时" && baselineComparison && !baselineComparison.isSameRun && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                      baselineComparison.deltaMakespanS < -0.005
                        ? "bg-emerald-500/15 text-emerald-300"
                        : baselineComparison.deltaMakespanS > 0.005
                          ? "bg-amber-500/15 text-amber-300"
                          : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {signedDelta(baselineComparison.deltaMakespanS, "s")} ({signedPct(baselineComparison.deltaMakespanPct)})
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant={baseline ? "secondary" : "outline"}
            onClick={pinCurrentBaseline}
            title="固定当前批量结果作为基准，后续替换设备包或修改节拍重跑后可对比 Δ"
          >
            <Pin className="size-3.5" />
            <span>{baseline ? (baselineComparison?.isSameRun ? "已固定为对照" : "更新对照基准") : "固定为对照"}</span>
          </Button>
          {baseline && (
            <Button size="sm" variant="ghost" aria-label="清除对照基准" title="清除对照基准" onClick={clearCurrentBaseline}>
              <PinOff className="size-3.5" />
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            aria-label="导出时间线 CSV"
            title="导出时间线 CSV"
            onClick={() => downloadBlob("\uFEFF" + factoryTimelineCsv(result), layout.name + "-工序时间线.csv", "text/csv;charset=utf-8")}
          >
            <Download />
            <span className="hidden sm:inline">导出时间线 CSV</span>
          </Button>
        </div>
      </header>

      {baselineComparison && (
        <section aria-label="批量对照基准对比" className="surface min-w-0 space-y-2.5 border-primary/35 p-3 text-xs sm:p-4">
          {baselineComparison.isSameRun ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="font-semibold text-primary">已固定基准批量：{baseline!.label}（整批 {seconds(baselineComparison.baseMakespan)} · 累计等待 {seconds(baselineComparison.baseWaitS)}）</p>
                <p className="text-muted-foreground">前往「设备布局」替换某台工位的设备包或调整节拍后重新运行同一批工件，此处将直接显示整批完工时间 Δ 与各工位利用率变化。</p>
              </div>
              {onEditResource && (
                <Button size="sm" variant="secondary" onClick={() => onEditResource(resource.id)}>
                  <SlidersHorizontal />替换工位设备并对比
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                <div className="min-w-0">
                  <h4 className="text-sm font-semibold">
                    对照基准变化 · {baselineComparison.changedResources.length ? `已改工位：${baselineComparison.changedResources.join("、")}` : "工况对比"}
                  </h4>
                  <p className="mt-0.5 text-muted-foreground">
                    基准整批 {seconds(baselineComparison.baseMakespan)} → 当前 {seconds(result.makespanS)}
                    {Math.abs(baselineComparison.deltaMakespanS) < 0.005
                      ? " · 整批时间未缩短，瓶颈仍在高利用率工位"
                      : baselineComparison.deltaMakespanS < 0
                        ? " · 整批完工明显缩短"
                        : " · 整批完工时间变长"}
                  </p>
                </div>
                {!baselineComparison.sameBatch && (
                  <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200">
                    <AlertTriangle className="size-3.5 shrink-0 text-amber-300" />
                    批量或投料间隔已变动，仅作两组工况差值参考
                  </span>
                )}
              </div>
              <dl className="grid gap-2 sm:grid-cols-3">
                <div className="surface-inset p-2.5">
                  <dt className="text-[11px] text-muted-foreground">整批完工时间 Δ</dt>
                  <dd className={`mono mt-1 text-base font-semibold ${
                    baselineComparison.deltaMakespanS < -0.005 ? "text-emerald-300" : baselineComparison.deltaMakespanS > 0.005 ? "text-amber-300" : "text-foreground"
                  }`}>
                    {signedDelta(baselineComparison.deltaMakespanS, "s")} <span className="text-xs">({signedPct(baselineComparison.deltaMakespanPct)})</span>
                  </dd>
                </div>
                <div className="surface-inset p-2.5">
                  <dt className="text-[11px] text-muted-foreground">累计等待时间 Δ</dt>
                  <dd className={`mono mt-1 text-base font-semibold ${
                    baselineComparison.deltaWaitS < -0.005 ? "text-emerald-300" : baselineComparison.deltaWaitS > 0.005 ? "text-amber-300" : "text-foreground"
                  }`}>
                    {signedDelta(baselineComparison.deltaWaitS, "s")}
                  </dd>
                  <span className="text-[11px] text-muted-foreground">基准 {seconds(baselineComparison.baseWaitS)} → 当前 {seconds(currentWaitTotal)}</span>
                </div>
                <div className="surface-inset p-2.5">
                  <dt className="text-[11px] text-muted-foreground">整批吞吐率 Δ</dt>
                  <dd className={`mono mt-1 text-base font-semibold ${
                    baselineComparison.deltaThroughput > 0.005 ? "text-emerald-300" : baselineComparison.deltaThroughput < -0.005 ? "text-amber-300" : "text-foreground"
                  }`}>
                    {signedDelta(baselineComparison.deltaThroughput, "件/分")}
                  </dd>
                  <span className="text-[11px] text-muted-foreground">基准 {number.format(baselineComparison.baseThroughput)} → 当前 {number.format(currentThroughputPerMin)} 件/分</span>
                </div>
              </dl>
              <div className="thin-scrollbar overflow-x-auto">
                <table aria-label="各工位利用率对照" className="w-full min-w-[360px] border-collapse text-right tabular-nums">
                  <thead className="border-b text-[11px] text-muted-foreground">
                    <tr>
                      <th className="py-1.5 text-left font-normal">工位 / 设备（点击定位）</th>
                      <th className="py-1.5 font-normal">基准利用率</th>
                      <th className="py-1.5 font-normal">当前利用率</th>
                      <th className="py-1.5 font-normal">Δ 百分点</th>
                      <th className="py-1.5 text-left font-normal pl-3">状态标记</th>
                    </tr>
                  </thead>
                  <tbody>
                    {baselineComparison.rows.map(row => (
                      <tr
                        key={row.id}
                        className={`border-b last:border-0 ${row.id === resource.id ? "bg-primary/10" : "hover:bg-muted/40"}`}
                      >
                        <td className="py-1.5 text-left">
                          <button type="button" className="font-medium text-foreground hover:text-primary hover:underline" onClick={() => select(row.id)}>
                            {row.name}
                          </button>
                        </td>
                        <td className="mono">{row.prevUtil !== undefined ? `${pctNum.format(row.prevUtil)}%` : "新增"}</td>
                        <td className="mono font-medium">{pctNum.format(row.currUtil)}%</td>
                        <td className={`mono ${
                          row.deltaUtil === undefined ? "text-muted-foreground"
                            : row.deltaUtil < -0.05 ? "text-emerald-300"
                            : row.deltaUtil > 0.05 ? "text-amber-300" : "text-muted-foreground"
                        }`}>
                          {row.deltaUtil === undefined ? "—" : `${row.deltaUtil > 0 ? "+" : row.deltaUtil < 0 ? "−" : ""}${pctNum.format(Math.abs(row.deltaUtil))} pt`}
                        </td>
                        <td className="py-1.5 pl-3 text-left text-[11px]">
                          {row.modified && <span className="mr-1 rounded bg-primary/15 px-1.5 py-0.5 text-primary">配置已改</span>}
                          {row.id === baselineComparison.maxUtilId && <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">最高负荷</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      <div className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,2.15fr)_minmax(18rem,1fr)]">
        <div className="surface min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center gap-1 border-b p-2 sm:gap-2 sm:px-4 sm:py-3">
            <Button
              size="sm"
              className="gap-1 px-2"
              aria-label={playing ? "暂停工厂回放" : "播放工厂回放"}
              onClick={togglePlay}
            >
              {playing ? <Pause /> : <Play />}
              {playing ? "暂停" : "回放"}
            </Button>
            <select
              aria-label="回放速度"
              className="h-8 rounded border bg-background px-1 text-xs"
              value={speed}
              onChange={e => setSpeed(Number(e.target.value))}
            >
              {[0.5, 1, 2, 4, 10].map(n => (
                <option key={n} value={n}>
                  {n}×
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="ghost"
              className="size-8"
              aria-label="上一事件"
              title="上一事件 (←)"
              disabled={time === 0}
              onClick={() => stepEvent(false)}
            >
              <ChevronLeft />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="size-8"
              aria-label="下一事件"
              title="下一事件 (→)"
              disabled={time === result.makespanS}
              onClick={() => stepEvent(true)}
            >
              <ChevronRight />
            </Button>
            <output aria-label="工厂当前时刻" htmlFor={slider} className="mono ml-auto text-sm font-semibold text-primary sm:order-last">
              {seconds(time)}
            </output>
            <input
              id={slider}
              type="range"
              aria-label="工厂仿真时间"
              min={0}
              max={result.makespanS}
              step="any"
              value={time}
              aria-valuetext={seconds(time)}
              onChange={e => {
                const t = e.currentTarget.valueAsNumber;
                seek(t >= sliderEnd ? result.makespanS : t);
              }}
              onKeyDown={e => {
                if (e.key === "Home" || e.key === "End") {
                  e.preventDefault();
                  e.stopPropagation();
                  seek(e.key === "Home" ? 0 : result.makespanS);
                } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                  e.preventDefault();
                  e.stopPropagation();
                  stepEvent(e.key === "ArrowRight");
                }
              }}
              className="block h-6 w-full cursor-pointer accent-primary sm:min-w-0 sm:flex-1"
            />
          </div>
          <FactoryScene {...{ layout, result, frame, selectedId: resource.id, onSelect: select }} />
        </div>
        <aside aria-label="工厂设备状态" className="surface min-w-0 space-y-4 p-4 lg:p-5">
          <div className="space-y-2">
            <label className="block">
              <span className="mb-2 block text-sm font-semibold">观察设备</span>
              <select className={selectClass} value={resource.id} onChange={e => select(e.target.value)}>
                {result.resources.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {titles[r.role]}
                  </option>
                ))}
              </select>
            </label>
            <p className="break-words text-[11px] text-muted-foreground">
              {resource.modelRef.id} · {resource.modelRef.version}
            </p>
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <p
                aria-label="设备当前状态"
                className={pose.phase === "idle" ? "text-sm font-medium text-muted-foreground" : "text-sm font-semibold text-emerald-300"}
              >
                {equipmentPhases[pose.phase]}
              </p>
              {pose.operation && jobId !== pose.operation.jobId &&
                <Button size="sm" variant="secondary" className="text-xs" onClick={() => { seek(time); setJob(pose.operation!.jobId); }}><Crosshair />跟踪此工件</Button>}
              {!pose.operation && next &&
                <Button size="sm" variant="secondary" className="text-xs" onClick={() => { seek(next.dispatchS); setJob(next.jobId); }}>定位下次任务<ChevronRight /></Button>}
            </div>
            {pose.operation ? (
              <p className="break-words text-xs leading-5">
                {lineName(pose.operation.lineId)} · {stageName(pose.operation)} · {pose.operation.jobId}
              </p>
            ) : (
              <p className="break-words text-xs text-muted-foreground">
                {next ? `下次任务 ${seconds(next.dispatchS)} · ${next.jobId}` : scheduled.length ? "本批任务已完成" : "本批无任务"}
              </p>
            )}
            {stationQueueNow.length > 0 && (
              <div className="mt-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                <p className="font-medium">当前有 {stationQueueNow.length} 件工件正在排队等候本工位</p>
                <p className="mt-0.5 text-amber-200/85">
                  排队工件：{stationQueueNow.map(p => p.id).join("、")}
                  {pose.operation ? ` · 当前占用：${pose.operation.jobId}（预计 ${seconds(pose.operation.finishS)} 完工）` : ""}
                </p>
              </div>
            )}
            <output aria-label="设备当前位置" className="mono block text-[11px] text-muted-foreground">
              X {number.format(pose.point[0])} · Y {number.format(pose.point[1])} m
            </output>
          </div>
          <div className="space-y-1.5 border-t pt-3">
            <div className="flex justify-between text-xs">
              <span>整批利用率</span>
              <output aria-label="设备整批利用率" className="mono">
                {number.format(utilization * 100)}%
              </output>
            </div>
            <div className="h-1 rounded bg-muted">
              <div className="h-full rounded bg-primary" style={{ width: Math.min(100, utilization * 100) + "%" }} />
            </div>
            <p className="text-[11px] leading-5 text-muted-foreground">
              作业 {seconds(resource.busyS)}
              {resource.reservedS > 0 && ` · 预占等料 ${seconds(resource.reservedS)}`}
            </p>
            {!!lines.length && (
              <p className="break-words text-[11px] text-muted-foreground">{lines.map(l => l.name).join(" · ")}</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {onOpenStructure && <Button size="sm" variant="outline" onClick={() => { seek(time); onOpenStructure(resource.id); }}>拆解此设备</Button>}
            {onOpenMotor && motorResourceIds?.includes(resource.id) &&
              <Button size="sm" variant="outline" onClick={() => { seek(time); onOpenMotor(resource.id); }}>组电机与试跑轴</Button>}
            {onOpenContour && contourResourceIds?.includes(resource.id) &&
              <Button size="sm" variant="outline" onClick={() => { seek(time); onOpenContour(resource.id); }}>打开三轴加工</Button>}
            {onEditResource && (
              <Button size="sm" variant="outline" onClick={() => { seek(time); onEditResource(resource.id); }}>
                <SlidersHorizontal />
                编辑此设备
              </Button>
            )}
          </div>
          <div className="space-y-1.5 border-t pt-3">
            <label className="block">
              <span className="field-label">跟踪工件</span>
              <select className={selectClass} value={part.id} onChange={e => setJob(e.target.value)}>
                {result.jobs.map(j => (
                  <option key={j.id} value={j.id}>
                    {lineName(j.lineId)} · {j.id}
                  </option>
                ))}
              </select>
            </label>
            <p aria-label="工件当前状态" className="break-words text-xs font-medium">
              {partPhases[part.phase]}
              {part.operation && ` · ${stageName(part.operation)}`}
            </p>
            {part.operation && (
              <p className="break-words text-xs text-muted-foreground">
                {part.phase === "waiting"
                  ? `等候转入 ${deviceName(part.operation.stationId)}`
                  : part.phase === "carrying" || part.phase === "pickup" || part.phase === "drop"
                    ? `${deviceName(part.operation.carrierId)} · ${deviceName(part.operation.fromStationId)} → ${deviceName(part.operation.stationId)}`
                    : deviceName(part.operation.stationId)}
              </p>
            )}
            {part.point && (
              <output aria-label="工件当前位置" className="mono block text-[11px] text-muted-foreground">
                X {number.format(part.point[0])} · Y {number.format(part.point[1])} m
              </output>
            )}
          </div>
        </aside>
      </div>

      <ResourceTimeline timeline={timeline} time={time} selected={resource.id} onSelect={select} onSeek={seek} />

      {(frame.waiting > 0 || blockedEvents.length > 0) && (
        <details className="rounded-md border bg-background/35 px-3 py-2.5" open={frame.waiting > 0}>
          <summary className="cursor-pointer text-sm font-medium">
            等待工件与阻塞队列定位 · 当前等待 {frame.waiting} 件 / 全批 {blockedEvents.length} 次等待（累计 {seconds(currentWaitTotal)}）
          </summary>
          <div className="mt-2.5 space-y-3 text-xs">
            {frame.waiting > 0 && (
              <div className="space-y-1.5">
                <p className="font-medium text-amber-300">当前时刻（{seconds(time)}）正在等待的工件</p>
                <ul className="grid gap-1.5 sm:grid-cols-2">
                  {frame.parts
                    .filter(p => p.phase === "waiting" && p.operation)
                    .map(p => {
                      const op = p.operation!;
                      const targetPose = frame.equipment.get(op.stationId);
                      const waitSoFar = Math.max(0, time - op.readyS);
                      const totalWait = Math.max(0, op.pickupStartS - op.readyS);
                      return (
                        <li key={p.id}>
                          <button
                            type="button"
                            className="flex w-full flex-col gap-0.5 rounded border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5 text-left hover:border-primary/60 hover:bg-primary/10"
                            onClick={() => {
                              setJob(p.id);
                              select(op.stationId);
                            }}
                          >
                            <span className="font-medium text-foreground">
                              {p.id} · {stageName(op)} → 等候 {deviceName(op.stationId)}
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              已等 {seconds(waitSoFar)} / 共 {seconds(totalWait)}
                              {targetPose?.operation ? ` · 瓶颈占用：${targetPose.operation.jobId}` : op.carrierId ? ` · 等待 ${deviceName(op.carrierId)} 取件` : ""}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </div>
            )}
            {blockedEvents.length > 0 && (
              <div className="space-y-1.5">
                <p className="font-medium text-muted-foreground">全批最长等待/阻塞事件（点击跳转至阻塞时刻并高亮对应工位）</p>
                <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {blockedEvents.slice(0, 9).map(ev => {
                    const activeEvent = time >= ev.op.readyS && time < ev.op.pickupStartS && resource.id === ev.op.stationId && jobId === ev.op.jobId;
                    return (
                      <li key={ev.id}>
                        <button
                          type="button"
                          aria-pressed={activeEvent}
                          className={`flex w-full flex-col gap-0.5 rounded border px-2.5 py-1.5 text-left transition-colors ${
                            activeEvent
                              ? "border-primary bg-primary/15 text-foreground"
                              : "border-border/70 bg-background/50 text-muted-foreground hover:border-primary/50 hover:text-foreground"
                          }`}
                          onClick={() => {
                            setJob(ev.op.jobId);
                            select(ev.op.stationId);
                            seek(ev.focusTimeS);
                          }}
                        >
                          <span className="flex items-center justify-between gap-2 font-medium text-foreground">
                            <span className="truncate">{ev.op.jobId} · {stageName(ev.op)}</span>
                            <span className="mono shrink-0 text-amber-300">等 {seconds(ev.waitS)}</span>
                          </span>
                          <span className="text-[11px]">
                            @{seconds(ev.op.readyS)} 等候 {deviceName(ev.op.stationId)}
                            {ev.blockerJobId ? `（${ev.blockerJobId} 占用中）` : ev.blockerCarrierJobId ? `（${deviceName(ev.op.carrierId)} 运送 ${ev.blockerCarrierJobId}）` : ""}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </details>
      )}
      <p className="text-right text-[11px] text-muted-foreground">快捷键：空格 播放/暂停 · ←/→ 步进事件 · Home/End 首尾跳转</p>
    </section>
  );
}

export default function FactoryPlayback(props: Props) {
  const [run, setRun] = useState({ result: props.result, revision: 0 });
  if (run.result !== props.result) setRun({ result: props.result, revision: run.revision + 1 });
  return <Playback key={run.revision} {...props} />;
}
