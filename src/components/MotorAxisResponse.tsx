import { useId, useMemo, useState } from "react";
import { Download, GitCompareArrows, Pin, PinOff } from "lucide-react";
import { SERVO_AXIS_MODEL } from "@contracts/servo-axis";
import type { MotorAxisResult } from "@/lib/modelica-motor-runtime";
import { alignAxisSample, formatAxisValue as number, formatSignedAxisDelta, nearestSample, type AxisSample } from "@/lib/axis-response";
import { downloadBlob } from "@/lib/download";
import { Button } from "@/components/ui/button";
import AxisTrace from "./AxisTrace";

type BaselineEntry = {
  result: MotorAxisResult;
  targetMm: number;
  motorName: string;
  isCurrent?: boolean;
};

type Props = {
  result: MotorAxisResult;
  name: string;
  targetMm: number;
  leadMmPerRev: number;
  motorName: string;
  statusBadge?: { tone: "idle" | "running" | "fresh" | "stale" | "error"; text: string };
  modelInfo?: string;
  baseline?: BaselineEntry | null;
  onPinBaseline?: () => void;
  onClearBaseline?: () => void;
};

export default function MotorAxisResponse({
  result,
  name,
  targetMm,
  leadMmPerRev,
  motorName,
  statusBadge,
  modelInfo,
  baseline,
  onPinBaseline,
  onClearBaseline,
}: Props) {
  const { samples } = result;
  const last = samples.length - 1;
  const [index, setIndex] = useState(() => nearestSample(samples, 100));
  const [motor, viewMotor] = useState(false);
  const slider = useId();
  const safeIndex = Math.min(index, last);
  const cursor = samples[safeIndex];
  const end = samples[last];

  const data = useMemo<AxisSample[]>(
    () => samples.map((s) => ({ timeMs: s.timeMs, position: s.positionMm, velocity: s.velocityMmS, angle: s.angleDeg, speed: s.speedRpm, torque: s.motorTorqueNm })),
    [samples],
  );
  const baselineData = useMemo<AxisSample[] | undefined>(
    () =>
      baseline
        ? baseline.result.samples.map((s) => ({
            timeMs: s.timeMs,
            position: s.positionMm,
            velocity: s.velocityMmS,
            angle: s.angleDeg,
            speed: s.speedRpm,
            torque: s.motorTorqueNm,
          }))
        : undefined,
    [baseline],
  );
  const baselineAligned = useMemo(
    () => (baselineData ? alignAxisSample(baselineData, cursor.timeMs) : null),
    [baselineData, cursor.timeMs],
  );
  const baselineRawSample = useMemo(() => {
    if (!baseline || !baselineAligned?.aligned || !baselineAligned.sample) return null;
    const idx = nearestSample(baseline.result.samples, cursor.timeMs);
    return baseline.result.samples[idx] ?? null;
  }, [baseline, baselineAligned, cursor.timeMs]);

  const peakSpeedIdx = useMemo(() => {
    let best = 0;
    let maxAbs = -1;
    for (let i = 0; i < samples.length; i++) {
      const v = Math.abs(samples[i].speedRpm);
      if (v > maxAbs) {
        maxAbs = v;
        best = i;
      }
    }
    return best;
  }, [samples]);

  function exportCsv() {
    const header = "time_ms,target_mm,position_mm,velocity_mm_s,angle_deg,speed_rpm,current_A,motor_torque_Nm";
    const rows = samples.map((s) => [s.timeMs, targetMm, s.positionMm, s.velocityMmS, s.angleDeg, s.speedRpm, s.currentA, s.motorTorqueNm].join(","));
    downloadBlob("\uFEFF" + [header, ...rows].join("\r\n") + "\r\n", `${name}-${motorName}-${targetMm}mm.csv`, "text/csv;charset=utf-8");
  }

  return (
    <section aria-label="装机位置阶跃响应" className="surface min-w-0 space-y-3 p-3 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-words font-semibold">{name}位置阶跃响应</h3>
            {statusBadge && (
              <span role="status" className="axis-status-pill" data-tone={statusBadge.tone}>
                {statusBadge.text}
              </span>
            )}
          </div>
          <p className="mt-1 break-words text-xs text-muted-foreground">
            {motorName} · 指令 {number(targetMm)} mm · 终点 {number(end.timeMs)} ms
            <span className={result.settled ? "ml-2 text-emerald-300" : "ml-2 text-amber-300"}>
              {result.settled ? "已到位" : "观察时间内未到位"}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onPinBaseline && (
            <Button
              type="button"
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
          <Button type="button" size="sm" variant="outline" className="h-8 text-xs" onClick={exportCsv}>
            <Download className="size-3.5" />导出响应 CSV
          </Button>
        </div>
      </header>

      {baseline && (
        <div className="axis-banner" data-tone="baseline">
          <div className="min-w-0 space-y-0.5">
            <p className="flex flex-wrap items-center gap-1.5 font-medium text-amber-200">
              <GitCompareArrows className="size-3.5 shrink-0" />
              对照电机：{baseline.motorName} · 指令 {number(baseline.targetMm)} mm
            </p>
            {baseline.isCurrent ? (
              <p className="text-[11px] text-muted-foreground">已锁定当前电机为对照。更换转子/电机修订或修改指令后重跑，即可同图叠加双曲线。</p>
            ) : baselineAligned?.outOfRange ? (
              <p className="text-[11px] text-amber-200/85">对照已于 {number(baselineAligned.endMs)} ms 结束，当前时刻超出对照时间窗。</p>
            ) : (
              <p className="text-[11px] text-emerald-300/90">
                已按 {number(cursor.timeMs)} ms 对齐对照曲线
                {baseline.targetMm !== targetMm ? `（注意：目标指令也从 ${number(baseline.targetMm)} mm 变为 ${number(targetMm)} mm）` : ""}
              </p>
            )}
          </div>
          {onClearBaseline && (
            <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs text-muted-foreground" onClick={onClearBaseline}>
              <PinOff className="size-3.5" />解除对照
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="曲线观测对象">
          <Button type="button" variant={!motor ? "secondary" : "ghost"} size="sm" aria-pressed={!motor} onClick={() => viewMotor(false)}>
            工作台
          </Button>
          <Button type="button" variant={motor ? "secondary" : "ghost"} size="sm" aria-pressed={motor} onClick={() => viewMotor(true)}>
            电机轴
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {end.timeMs >= 100 && (
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setIndex(nearestSample(samples, 100))}>
              100 ms
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setIndex(peakSpeedIdx)}>
            峰值转速
          </Button>
          <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setIndex(last)}>
            终点
          </Button>
        </div>
      </div>

      <div className="axis-scrub">
        <label htmlFor={slider} className="text-xs text-muted-foreground">
          采样时间
        </label>
        <input
          id={slider}
          type="range"
          min={0}
          max={end.timeMs}
          step="any"
          value={cursor.timeMs}
          aria-valuetext={number(cursor.timeMs) + " 毫秒"}
          onChange={(e) => setIndex(nearestSample(samples, e.currentTarget.valueAsNumber))}
          onKeyDown={(e) => {
            if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(e.key)) return;
            e.preventDefault();
            setIndex(Math.max(0, Math.min(last, safeIndex + (e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : -1))));
          }}
        />
        <output htmlFor={slider} aria-label="当前采样时刻">
          {number(cursor.timeMs)} ms
        </output>
      </div>

      <div className="axis-chart grid min-w-0 gap-3 xl:grid-cols-2">
        <AxisTrace
          data={data}
          metric={motor ? "angle" : "position"}
          cursor={data[safeIndex]}
          target={motor ? (targetMm / leadMmPerRev) * 360 : targetMm}
          baselineData={baselineData}
          baselineLabel={baseline ? "对照" : undefined}
          onSeek={setIndex}
        />
        <AxisTrace
          data={data}
          metric={motor ? "speed" : "velocity"}
          cursor={data[safeIndex]}
          target={0}
          baselineData={baselineData}
          baselineLabel={baseline ? "对照" : undefined}
          onSeek={setIndex}
        />
      </div>
      <p className="text-center text-xs text-muted-foreground">时间（ms） · 点击或按住拖拽曲线刷选游标，聚焦后可用 ← / → 逐帧微调</p>

      <dl className="axis-compare-grid" aria-label="电机瞬态采样值">
        {(
          [
            ["电机转角", cursor.angleDeg, baselineRawSample?.angleDeg, "°"],
            ["电机转速", cursor.speedRpm, baselineRawSample?.speedRpm, "rpm"],
            ["q 轴电流", cursor.currentA, baselineRawSample?.currentA, "A"],
            ["电磁转矩", cursor.motorTorqueNm, baselineRawSample?.motorTorqueNm, "N·m"],
          ] as const
        ).map(([label, value, baseVal, unit]) => {
          const delta = baseVal !== undefined ? value - baseVal : undefined;
          return (
            <div key={label}>
              <dt>{label}</dt>
              <dd aria-label={label + "采样值"}>
                {number(value)}
                <small>{unit}</small>
              </dd>
              {baseline && (
                <p className="axis-subnote">
                  {delta !== undefined ? (
                    <span
                      className={`mono font-medium ${
                        Math.abs(delta) < 1e-9 ? "text-muted-foreground" : delta > 0 ? "text-emerald-300" : "text-amber-300"
                      }`}
                    >
                      Δ {formatSignedAxisDelta(delta, unit)}
                    </span>
                  ) : (
                    "超出对照窗"
                  )}
                </p>
              )}
            </div>
          );
        })}
      </dl>

      <details className="axis-evidence">
        <summary>查看依据（装机修订、采样帧与到位判据）</summary>
        <div className="mt-2 space-y-1.5 leading-5">
          <p>
            <span className="font-medium text-foreground">当前装机：</span>
            {name} · {motorName} · 指令 {number(targetMm)} mm（折合电机转角 {number((targetMm / leadMmPerRev) * 360)}°）
          </p>
          {modelInfo && (
            <p>
              <span className="font-medium text-foreground">模型与轴参数：</span>
              {modelInfo}
            </p>
          )}
          <p className="mono">
            实时采样溯源：帧 #{safeIndex + 1}/{samples.length} · t = {number(cursor.timeMs)} ms · 工作台 {number(cursor.positionMm)} mm / {number(cursor.velocityMmS)} mm/s
          </p>
          <p>
            到位判据：电机转角误差 ±{SERVO_AXIS_MODEL.positionToleranceDeg}°、转速 ±{SERVO_AXIS_MODEL.speedToleranceRpm} rpm 连续保持 {SERVO_AXIS_MODEL.settleHoldMs} ms。以上读数全部来自浏览器 Modelica WASM 实时求解采样。
          </p>
        </div>
      </details>
    </section>
  );
}
