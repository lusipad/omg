import { useMemo, useRef } from "react";
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from "recharts";
import {
  alignAxisSample,
  formatAxisValue as number,
  formatSignedAxisDelta,
  metrics,
  nearestSample,
  type AxisSample,
  type Metric,
} from "@/lib/axis-response";

const baselineColor = "#f59e0b";

type MergedPoint = {
  timeMs: number;
  value?: number;
  baseline?: number;
};

export default function AxisTrace({
  data,
  metric,
  cursor,
  target,
  onSeek,
  baselineData,
  baselineLabel,
  currentLabel,
}: {
  data: AxisSample[];
  metric: Metric;
  cursor: AxisSample;
  target: number;
  onSeek?: (index: number) => void;
  baselineData?: AxisSample[];
  baselineLabel?: string;
  currentLabel?: string;
}) {
  const draggingRef = useRef(false);
  const value = cursor[metric];

  const merged = useMemo<MergedPoint[]>(() => {
    if (!baselineData?.length) {
      return data.map((point) => ({ timeMs: point.timeMs, value: point[metric] }));
    }
    const map = new Map<number, MergedPoint>();
    for (const point of data) {
      map.set(point.timeMs, { timeMs: point.timeMs, value: point[metric] });
    }
    for (const point of baselineData) {
      const bVal = point[metric];
      if (bVal === undefined) continue;
      const existing = map.get(point.timeMs);
      if (existing) existing.baseline = bVal;
      else map.set(point.timeMs, { timeMs: point.timeMs, baseline: bVal });
    }
    return Array.from(map.values()).sort((a, b) => a.timeMs - b.timeMs);
  }, [data, baselineData, metric]);

  if (value === undefined) return null;

  const position = metric === "position" || metric === "angle";
  const { label, aria, unit, color } = metrics[metric];
  const baselineAligned = baselineData?.length ? alignAxisSample(baselineData, cursor.timeMs) : null;
  const baselineVal = baselineAligned?.sample?.[metric];
  const delta = baselineVal !== undefined ? value - baselineVal : undefined;

  const flatZero =
    merged.every((point) => (point.value ?? 0) === 0 && (point.baseline ?? 0) === 0) &&
    (!position || target === 0);
  const startMs = merged[0]?.timeMs ?? data[0].timeMs;
  const endMs = Math.max(startMs + 1, merged[merged.length - 1]?.timeMs ?? data[data.length - 1].timeMs);

  const cursorIndex = nearestSample(data, cursor.timeMs);

  function seekFromClientX(targetEl: HTMLDivElement, clientX: number) {
    if (!onSeek) return;
    const { left, width } = targetEl.getBoundingClientRect();
    const plotWidth = Math.max(1, width - 70);
    const ratio = Math.max(0, Math.min(1, (clientX - left - 52) / plotWidth));
    onSeek(nearestSample(data, startMs + ratio * (endMs - startMs)));
  }

  return (
    <figure className="min-w-0" aria-label={`${aria}曲线`}>
      <figcaption className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <i className="h-0.5 w-4" style={{ backgroundColor: color }} />
          {currentLabel ? `${label} · ${currentLabel}` : `${label}（${unit}）`}
        </span>
        {baselineData && baselineData.length > 0 && (
          <span className="inline-flex items-center gap-1.5 text-amber-300/90">
            <i className="w-4 border-t-2 border-dotted" style={{ borderColor: baselineColor }} />
            {baselineLabel ? `对照 · ${baselineLabel}` : "对照"}
          </span>
        )}
        {position && (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <i className="w-4 border-t border-dashed border-amber-300" />
            目标 {number(target)} {unit}
          </span>
        )}
        <span className="ml-auto flex items-baseline gap-2">
          <output aria-label={`${aria}读数`} className="mono font-medium">
            {number(value)} {unit}
          </output>
          {delta !== undefined && (
            <span
              className={`mono text-[11px] font-medium ${
                Math.abs(delta) < 1e-9 ? "text-muted-foreground" : delta > 0 ? "text-emerald-300" : "text-amber-300"
              }`}
              title={`相对对照差值：${formatSignedAxisDelta(delta, unit)}`}
            >
              Δ {formatSignedAxisDelta(delta, unit)}
            </span>
          )}
        </span>
      </figcaption>
      <div
        className={`axis-trace-interactive h-36 min-w-0 sm:h-40 ${onSeek ? "cursor-crosshair select-none touch-none" : ""}`}
        tabIndex={onSeek ? 0 : undefined}
        role={onSeek ? "slider" : undefined}
        aria-label={onSeek ? `${aria}交互时间游标，支持拖动与左右方向键微调` : undefined}
        aria-valuemin={onSeek ? data[0].timeMs : undefined}
        aria-valuemax={onSeek ? data[data.length - 1].timeMs : undefined}
        aria-valuenow={onSeek ? cursor.timeMs : undefined}
        aria-valuetext={onSeek ? `${number(cursor.timeMs)} ms，${label} ${number(value)} ${unit}` : undefined}
        onPointerDown={
          onSeek
            ? (event) => {
                if (event.button !== 0) return;
                draggingRef.current = true;
                event.currentTarget.setPointerCapture?.(event.pointerId);
                seekFromClientX(event.currentTarget, event.clientX);
              }
            : undefined
        }
        onPointerMove={
          onSeek
            ? (event) => {
                if (!draggingRef.current) return;
                seekFromClientX(event.currentTarget, event.clientX);
              }
            : undefined
        }
        onPointerUp={
          onSeek
            ? (event) => {
                draggingRef.current = false;
                if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }
            : undefined
        }
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        onKeyDown={
          onSeek
            ? (event) => {
                if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
                  event.preventDefault();
                  onSeek(Math.max(0, cursorIndex - 1));
                } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
                  event.preventDefault();
                  onSeek(Math.min(data.length - 1, cursorIndex + 1));
                } else if (event.key === "Home") {
                  event.preventDefault();
                  onSeek(0);
                } else if (event.key === "End") {
                  event.preventDefault();
                  onSeek(data.length - 1);
                }
              }
            : undefined
        }
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={merged} margin={{ left: 0, right: 18, top: 7, bottom: 0 }}>
            <CartesianGrid stroke="#2a3444" strokeDasharray="3 4" />
            <XAxis
              type="number"
              dataKey="timeMs"
              domain={[startMs, endMs]}
              height={23}
              tickCount={5}
              tickFormatter={number}
              stroke="#a1aaba"
              tick={{ fontSize: 11 }}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              type="number"
              width={52}
              domain={flatZero ? [-1, 1] : ["auto", "auto"]}
              tickCount={5}
              tickFormatter={number}
              stroke="#a1aaba"
              tick={{ fontSize: 11 }}
              tickLine={false}
              axisLine={false}
            />
            <ReferenceLine y={0} ifOverflow="extendDomain" stroke="#515e6d" />
            {position && <ReferenceLine y={target} ifOverflow="extendDomain" stroke="#e7bc72" strokeDasharray="5 4" />}
            {baselineData && baselineData.length > 0 && (
              <Line
                type="linear"
                dataKey="baseline"
                stroke={baselineColor}
                strokeWidth={1.8}
                strokeDasharray="4 3"
                dot={baselineData.length === 1}
                connectNulls
                isAnimationActive={false}
              />
            )}
            <Line
              type="linear"
              dataKey="value"
              stroke={color}
              strokeWidth={2}
              dot={data.length === 1}
              connectNulls
              isAnimationActive={false}
            />
            <ReferenceLine x={cursor.timeMs} stroke="#fc945f" strokeDasharray="3 3" />
            {baselineVal !== undefined && (
              <ReferenceDot x={cursor.timeMs} y={baselineVal} r={3.2} fill={baselineColor} stroke="#11151d" isFront />
            )}
            <ReferenceDot x={cursor.timeMs} y={value} r={3.8} fill={color} stroke="#11151d" isFront />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
