import { useEffect, useId, useMemo, useState } from "react";
import { Download, GitCompareArrows, Pause, Pin, PinOff, Play } from "lucide-react";
import {
  alignAxisSample,
  formatAxisValue as number,
  formatSignedAxisDelta,
  metrics,
  nearestSample,
  type AxisSample,
} from "@/lib/axis-response";
import AxisTrace from "./AxisTrace";
import type { LinearAssembly, LinearAssemblyResult } from "@contracts/linear-assembly";
import type { ImportedGeometry } from "@contracts/imported-physics";
import { Button } from "@/components/ui/button";
import { downloadBlob } from "@/lib/download";
import PhysicsScene, { type SceneSample } from "./PhysicsScene";

type BaselineEntry = {
  assembly: LinearAssembly;
  result: LinearAssemblyResult;
  summary: string;
  isCurrent?: boolean;
};

type Props = {
  assembly: LinearAssembly;
  result: LinearAssemblyResult;
  runSummary?: string;
  statusBadge?: { tone: "idle" | "running" | "fresh" | "stale" | "error"; text: string };
  baseline?: BaselineEntry | null;
  onPinBaseline?: () => void;
  onClearBaseline?: () => void;
};
type Samples = LinearAssemblyResult["samples"];

function sceneFor(samples: Samples) {
  const min = [...samples[0].tipMm];
  const max = [...min];
  const trail = samples.map(({ tipMm }): SceneSample => {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], tipMm[i]);
      max[i] = Math.max(max[i], tipMm[i]);
    }
    return { pointM: [tipMm[0] / 1000, tipMm[1] / 1000, tipMm[2] / 1000], geomPoses: [] };
  });
  const center = (i: number) => (min[i] + max[i]) / 2000;
  const geometry: ImportedGeometry = {
    meshes: [],
    geoms: [],
    centerM: [center(0), center(1), center(2)],
    extentM: Math.max(...max.map((value, i) => value - min[i])) / 1000 || 0.001,
  };
  return { geometry, trail };
}

function MotionReadout({ assembly, result, runSummary, statusBadge, baseline, onPinBaseline, onClearBaseline }: Props) {
  const { samples } = result;
  const lastIndex = samples.length - 1;
  const end = samples[lastIndex];
  const [index, setIndex] = useState(() => (end.timeMs >= 100 ? nearestSample(samples, 100) : lastIndex));
  const [fromMs, setFromMs] = useState<number | null>(null);
  const [axisId, setAxisId] = useState(assembly.axes[0].id);
  const [trajectory, setTrajectory] = useState(false);

  const axisIndex = Math.max(0, assembly.axes.findIndex((axis) => axis.id === axisId));
  const axis = assembly.axes[axisIndex];
  const safeIndex = Math.min(index, lastIndex);
  const sample = samples[safeIndex];
  const slider = useId();

  const { geometry, trail } = useMemo(() => sceneFor(samples), [samples]);
  const data = useMemo<AxisSample[]>(
    () =>
      samples.map((point) => ({
        timeMs: point.timeMs,
        position: point.positionMm[axisIndex],
        velocity: point.velocityMmS[axisIndex],
        torque: point.motorTorqueNm?.[axisIndex],
        force: point.axialForceN?.[axisIndex],
      })),
    [samples, axisIndex],
  );

  const baselineAxisIndex = baseline ? baseline.assembly.axes.findIndex((a) => a.id === axis.id) : -1;
  const baselineData = useMemo<AxisSample[] | undefined>(() => {
    if (!baseline || baselineAxisIndex < 0) return undefined;
    return baseline.result.samples.map((point) => ({
      timeMs: point.timeMs,
      position: point.positionMm[baselineAxisIndex],
      velocity: point.velocityMmS[baselineAxisIndex],
      torque: point.motorTorqueNm?.[baselineAxisIndex],
      force: point.axialForceN?.[baselineAxisIndex],
    }));
  }, [baseline, baselineAxisIndex]);

  const baselineAligned = useMemo(
    () => (baselineData ? alignAxisSample(baselineData, sample.timeMs) : null),
    [baselineData, sample.timeMs],
  );

  const peakVelIndex = useMemo(() => {
    let best = 0;
    let bestAbs = -1;
    for (let i = 0; i < data.length; i++) {
      const abs = Math.abs(data[i].velocity);
      if (abs > bestAbs) {
        bestAbs = abs;
        best = i;
      }
    }
    return best;
  }, [data]);

  useEffect(() => {
    if (fromMs === null) return;
    const origin = performance.now() - fromMs;
    let frame = 0;
    function tick(now: number) {
      const timeMs = now - origin;
      setIndex(nearestSample(samples, timeMs));
      if (timeMs >= end.timeMs) setFromMs(null);
      else frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [fromMs, samples, end.timeMs]);

  function seek(next: number) {
    setFromMs(null);
    setIndex(Math.max(0, Math.min(lastIndex, next)));
  }

  function exportCsv() {
    const columns = [metrics.position.column, metrics.velocity.column, ...(end.motorTorqueNm ? [metrics.torque.column, metrics.force.column] : [])];
    const header = ["time_ms", ...assembly.axes.flatMap((a) => columns.map((name) => `${a.id}_${name}`)), "tip_x_mm", "tip_y_mm", "tip_z_mm"];
    const lines = samples.map((point) =>
      [
        point.timeMs,
        ...assembly.axes.flatMap((_, i) => [
          point.positionMm[i],
          point.velocityMmS[i],
          ...(point.motorTorqueNm && point.axialForceN ? [point.motorTorqueNm[i], point.axialForceN[i]] : []),
        ]),
        ...point.tipMm,
      ].join(","),
    );
    downloadBlob("\uFEFF" + [header.join(","), ...lines].join("\r\n") + "\r\n", `${assembly.name}-轴响应.csv`, "text/csv;charset=utf-8");
  }

  const readings = end.motorTorqueNm && end.axialForceN ? (["position", "velocity", "torque", "force"] as const) : (["position", "velocity"] as const);

  return (
    <section className="surface axis-readout min-w-0 space-y-4" aria-label="直线装配运动结果">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3>运动结果</h3>
            {statusBadge && (
              <span role="status" className="axis-status-pill" data-tone={statusBadge.tone}>
                {statusBadge.text}
              </span>
            )}
          </div>
          <p className="mt-1 break-words text-xs text-muted-foreground">
            {runSummary ? `${runSummary} · ` : ""}仿真终点 {number(end.timeMs)} ms
            <span className={result.settled ? "ml-1.5 text-emerald-300" : "ml-1.5 text-amber-300"}>
              {result.settled ? "全部轴已到位" : "观察时间内未全部到位"}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onPinBaseline && (
            <Button
              size="sm"
              variant={baseline?.isCurrent ? "secondary" : "outline"}
              className="h-8 gap-1.5 text-xs"
              onClick={() => {
                if (baseline?.isCurrent) onClearBaseline?.();
                else onPinBaseline();
              }}
            >
              {baseline?.isCurrent ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
              {baseline?.isCurrent ? "取消对照" : baseline ? "更新对照" : "固定为对照"}
            </Button>
          )}
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={exportCsv}>
            <Download className="size-3.5" />导出响应 CSV
          </Button>
        </div>
      </header>

      {baseline && (
        <div className="axis-banner" data-tone="baseline">
          <div className="min-w-0 space-y-0.5">
            <p className="flex flex-wrap items-center gap-1.5 font-medium text-amber-200">
              <GitCompareArrows className="size-3.5 shrink-0" />
              对照基准：{baseline.assembly.name} · {baseline.summary}
            </p>
            {baselineAxisIndex < 0 ? (
              <p className="text-[11px] text-amber-200/85">对照装配中不包含「{axis.id}」轴，无法叠加该轴曲线。</p>
            ) : baseline.isCurrent ? (
              <p className="text-[11px] text-muted-foreground">已锁定当前配置为对照。修改左侧导程、负载或目标位移并重跑即可同图对比差值。</p>
            ) : baselineAligned?.outOfRange ? (
              <p className="text-[11px] text-amber-200/85">对照已于 {number(baselineAligned.endMs)} ms 结束，当前时刻超出对照时间窗。</p>
            ) : (
              <p className="text-[11px] text-emerald-300/90">已按同一时刻对齐 {axis.id} 轴位移、速度与力矩曲线，带符号差值 Δ = 本次 − 对照。</p>
            )}
          </div>
          {onClearBaseline && (
            <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs text-muted-foreground" onClick={onClearBaseline}>
              <PinOff className="size-3.5" />解除对照
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] font-medium">
          观测轴
          <select
            className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm font-normal"
            value={axis.id}
            onChange={(event) => setAxisId(event.target.value)}
          >
            {assembly.axes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.id} · {item.module}
              </option>
            ))}
          </select>
        </label>
        <div role="group" aria-label="运动结果视图" className="flex rounded-lg border bg-background/50 p-1">
          <Button size="sm" variant={trajectory ? "ghost" : "secondary"} aria-pressed={!trajectory} onClick={() => setTrajectory(false)}>
            轴响应
          </Button>
          <Button size="sm" variant={trajectory ? "secondary" : "ghost"} aria-pressed={trajectory} onClick={() => setTrajectory(true)}>
            末端轨迹
          </Button>
        </div>
      </div>

      <div className="axis-scrub">
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          disabled={lastIndex === 0}
          onClick={() => {
            if (fromMs !== null) setFromMs(null);
            else {
              const start = safeIndex === lastIndex ? 0 : safeIndex;
              setIndex(start);
              setFromMs(samples[start].timeMs);
            }
          }}
        >
          {fromMs === null ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          {fromMs === null ? "回放" : "暂停"}
        </Button>
        <label htmlFor={slider} className="text-xs text-muted-foreground">
          采样时间
        </label>
        <input
          id={slider}
          type="range"
          min={samples[0].timeMs}
          max={end.timeMs}
          step="any"
          value={sample.timeMs}
          disabled={lastIndex === 0}
          aria-valuetext={`${number(sample.timeMs)} 毫秒`}
          onChange={(event) => seek(nearestSample(samples, event.currentTarget.valueAsNumber))}
          onKeyDown={(event) => {
            if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(event.key)) return;
            event.preventDefault();
            seek(safeIndex + (event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : -1));
          }}
        />
        <output aria-label="当前采样时刻" htmlFor={slider}>
          {number(sample.timeMs)} ms
        </output>
        <div className="flex flex-wrap items-center gap-1">
          {end.timeMs >= 100 && (
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => seek(nearestSample(samples, 100))}>
              100 ms
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => seek(peakVelIndex)}>
            峰值速度
          </Button>
          <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => seek(lastIndex)}>
            终点
          </Button>
        </div>
      </div>

      <dl className="axis-compare-grid" aria-label="当前采样值">
        {readings.map((key) => {
          const value = data[safeIndex][key];
          if (value === undefined) return null;
          const bVal = baselineAligned?.sample?.[key];
          const delta = bVal !== undefined ? value - bVal : undefined;
          return (
            <div key={key}>
              <dt>{metrics[key].label}</dt>
              <dd style={{ color: metrics[key].color }}>
                {value && Math.abs(value) < 0.001 ? value.toExponential(2) : number(value)}
                <small>{metrics[key].unit}</small>
              </dd>
              {baseline && (
                <p className="axis-subnote">
                  {delta !== undefined ? (
                    <span
                      className={`mono font-medium ${
                        Math.abs(delta) < 1e-9 ? "text-muted-foreground" : delta > 0 ? "text-emerald-300" : "text-amber-300"
                      }`}
                    >
                      Δ {formatSignedAxisDelta(delta, metrics[key].unit)}
                    </span>
                  ) : (
                    "对照无对齐值"
                  )}
                </p>
              )}
            </div>
          );
        })}
      </dl>

      {trajectory ? (
        <div className="min-w-0">
          <PhysicsScene geometry={geometry} sample={trail[safeIndex]} trail={trail} unit="mm" title="直线装配末端三维轨迹" pointName="末端" coordinateLabel="装配末端世界坐标" />
          <p className="mt-2 text-xs text-muted-foreground">
            终点 <output aria-label="末端终点坐标" className="mono">X {number(end.tipMm[0])} · Y {number(end.tipMm[1])} · Z {number(end.tipMm[2])} mm</output>
          </p>
        </div>
      ) : (
        <>
          <div className="axis-chart grid min-w-0 gap-x-5 gap-y-3 md:grid-cols-2">
            {readings.map((metric) => (
              <AxisTrace
                key={metric}
                data={data}
                metric={metric}
                cursor={data[safeIndex]}
                target={axis.targetMm}
                baselineData={baselineData}
                baselineLabel={baseline ? "对照" : undefined}
                onSeek={seek}
              />
            ))}
          </div>
          <p className="text-center text-xs text-muted-foreground">时间（ms） · 点击或拖拽任一曲线刷选游标，聚焦后可用 ← / → 逐帧微调</p>
        </>
      )}
    </section>
  );
}

export default function LinearAssemblyResults(props: Props) {
  const [run, setRun] = useState({ samples: props.result.samples, generation: 0 });
  if (run.samples !== props.result.samples) setRun({ samples: props.result.samples, generation: run.generation + 1 });
  if (!props.result.samples.length || !props.assembly.axes.length) return <p role="status">暂无轴运动采样。</p>;
  return <MotionReadout key={run.generation} {...props} />;
}
