import { useMemo, useRef, type PointerEvent } from "react";
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from "recharts";
import type { So101Sample } from "@contracts/so101";

const timeFormat = (value: number) => String(Number(value.toFixed(2)));
const valueFormat = (value: number) => String(Number(value.toPrecision(3)));

function nearestIndex(data: { time: number }[], targetTime: number) {
  let lo = 0, hi = data.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (data[mid].time < targetTime) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(data[lo - 1].time - targetTime) < Math.abs(data[lo].time - targetTime)) return lo - 1;
  return lo;
}

function Series({ data, sample, joint, position, onSeek }: {
  data: { time: number; target: number; position: number; velocity: number }[];
  sample: So101Sample;
  joint: number;
  position: boolean;
  onSeek: (index: number) => void;
}) {
  const title = position ? "关节角位置（°）" : "关节角速度（°/s）";
  const color = position ? "#ff8648" : "#83c8ff";
  const dragging = useRef(false);
  const startT = data[0]?.time ?? 0;
  const endT = data[data.length - 1]?.time ?? 0;

  function scrub(event: PointerEvent<HTMLDivElement>) {
    if (!data.length) return;
    const box = event.currentTarget.getBoundingClientRect();
    const plotLeft = box.left + 45;
    const plotWidth = Math.max(1, box.width - 45 - 12);
    const ratio = Math.max(0, Math.min(1, (event.clientX - plotLeft) / plotWidth));
    const targetTime = startT + ratio * (endT - startT);
    onSeek(nearestIndex(data, targetTime));
  }

  return <figure className="min-w-0" aria-label={title + "随时间变化曲线"}>
    <figcaption className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium">
      <span>{title}</span>
      {position && (
        <span className="inline-flex items-center gap-1.5 font-normal text-muted-foreground">
          <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-slate-200" />
          指令（虚线）
        </span>
      )}
      <span className="inline-flex items-center gap-1.5 font-normal text-muted-foreground">
        <span aria-hidden="true" className="h-0.5 w-4" style={{ backgroundColor: color }} />
        反馈（实线）
      </span>
    </figcaption>
    <div
      className="h-32 min-w-0 cursor-crosshair touch-none select-none"
      onPointerDown={(event) => {
        dragging.current = true;
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* noop */ }
        scrub(event);
      }}
      onPointerMove={(event) => {
        if (dragging.current) scrub(event);
      }}
      onPointerUp={(event) => {
        dragging.current = false;
        try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* noop */ }
      }}
      onPointerCancel={() => { dragging.current = false; }}
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={data} margin={{ left: 0, top: 6, right: 12, bottom: 0 }} onClick={({ activeTooltipIndex }) => {
          if (activeTooltipIndex != null && data[Number(activeTooltipIndex)]) onSeek(Number(activeTooltipIndex));
        }}>
          <CartesianGrid stroke="#303845" strokeDasharray="3 4" />
          <XAxis type="number" dataKey="time" domain={[startT, endT]} height={23} stroke="#a6afbb" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={timeFormat} />
          <YAxis width={45} domain={["auto", "auto"]} tickCount={4} stroke="#a6afbb" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={valueFormat} />
          {position && <Line dataKey="target" type="linear" isAnimationActive={false} stroke="#dce3ee" strokeDasharray="5 3" strokeWidth={1.6} dot={false} />}
          <Line dataKey={position ? "position" : "velocity"} type="linear" isAnimationActive={false} stroke={color} strokeWidth={2} dot={false} />
          <ReferenceLine x={sample.timeS} stroke="#b1b9c8" strokeDasharray="2 3" />
          <ReferenceDot x={sample.timeS} y={position ? sample.positionDeg[joint] : sample.velocityDegS[joint]} r={4} fill={color} stroke="#1b2027" isFront />
        </LineChart>
      </ResponsiveContainer>
    </div>
  </figure>;
}

export default function So101Trace({ samples, joint, sample, onSeek }: { samples: So101Sample[]; joint: number; sample: So101Sample; onSeek: (index: number) => void }) {
  const data = useMemo(() => samples.map((point) => ({
    time: point.timeS, target: point.targetDeg[joint], position: point.positionDeg[joint], velocity: point.velocityDegS[joint],
  })), [samples, joint]);
  return <div className="space-y-2">
    <Series data={data} sample={sample} joint={joint} position onSeek={onSeek} />
    <Series data={data} sample={sample} joint={joint} position={false} onSeek={onSeek} />
    <p className="text-center text-xs text-muted-foreground">时间（s） · 点击或拖拽曲线实时拖动 3D 姿态</p>
  </div>;
}
