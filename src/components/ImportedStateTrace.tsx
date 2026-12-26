import { useMemo, useRef, useState, type PointerEvent } from "react";
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from "recharts";
import type { ImportedModelInfo, ImportedSample } from "@contracts/imported-physics";

const tickText = (value: number) => String(Number(value.toPrecision(4)));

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

export default function ImportedStateTrace({ info, samples, sample, onSeek }: {
  info: ImportedModelInfo; samples: ImportedSample[]; sample: ImportedSample; onSeek: (index: number) => void;
}) {
  const [choice, setChoice] = useState(() => {
    // A free joint has seven position coordinates; show one that actually moved.
    const first = samples[0];
    for (const field of ["qpos", "qvel"] as const) {
      const i = first[field].findIndex((value, index) => samples.some((point) => point[field][index] !== value));
      if (i !== -1) return `${field}:${i}`;
    }
    return "qpos:0";
  });
  const dragging = useRef(false);
  const [name, offset] = choice.split(":");
  const field = name === "qvel" ? "qvel" : "qpos";
  const index = Number(offset);
  const channel = (field === "qvel" ? info.velocities : info.positions)[index];
  const data = useMemo(() => samples.map((item) => ({ time: item.timeS, value: item[field][index] })), [samples, field, index]);
  const values = data.map(({ value }) => value);
  const min = Math.min(...values), max = Math.max(...values);
  const margin = Math.max(Math.abs(max) * 0.04, 1e-6);
  const unit = channel.unit === "1" ? "无量纲" : channel.unit;
  const startT = data[0]?.time ?? 0;
  const endT = data[data.length - 1]?.time ?? 0;

  function scrub(event: PointerEvent<HTMLDivElement>) {
    if (!data.length) return;
    const box = event.currentTarget.getBoundingClientRect();
    const plotLeft = box.left + 52;
    const plotWidth = Math.max(1, box.width - 52 - 12);
    const ratio = Math.max(0, Math.min(1, (event.clientX - plotLeft) / plotWidth));
    const targetTime = startT + ratio * (endT - startT);
    onSeek(nearestIndex(data, targetTime));
  }

  return <figure aria-label="自由度时域曲线" className="surface-inset min-w-0 p-3">
    <figcaption className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[13px] font-medium">
          自由度时域曲线 <output className="mono ml-1.5 text-primary">{tickText(sample[field][index])} {unit}</output>
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <span aria-hidden="true" className="h-0.5 w-4 bg-[#7bc5ff]" />
          仿真反馈（实线 · {unit}）
        </span>
      </div>
      <label className="min-w-0 text-xs">
        <span className="sr-only">曲线状态量</span>
        <select className="h-8 w-full max-w-60 rounded border bg-background px-2 text-xs" value={choice} aria-label="曲线状态量" onChange={(event) => setChoice(event.target.value)}>
          <optgroup label="位置">{info.positions.map((item, i) => <option value={`qpos:${i}`} key={i}>{item.name} · 位置</option>)}</optgroup>
          <optgroup label="速度">{info.velocities.map((item, i) => <option value={`qvel:${i}`} key={i}>{item.name} · 速度</option>)}</optgroup>
        </select>
      </label>
    </figcaption>
    <div
      className="h-40 min-w-0 cursor-crosshair touch-none select-none"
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
        <LineChart data={data} margin={{ top: 6, right: 12, bottom: 0, left: 0 }} onClick={({ activeTooltipIndex }) => {
          if (activeTooltipIndex != null && samples[Number(activeTooltipIndex)]) onSeek(Number(activeTooltipIndex));
        }}>
          <CartesianGrid stroke="#303845" strokeDasharray="3 4" />
          <XAxis type="number" dataKey="time" domain={[startT, endT]} height={23} stroke="#a6afbb" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={tickText} />
          <YAxis width={52} domain={min === max ? [min - margin, max + margin] : ["auto", "auto"]} tickCount={5}
            ticks={min === max ? [min - margin, min, max + margin] : undefined} stroke="#a6afbb" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={tickText} />
          <Line dataKey="value" type="linear" isAnimationActive={false} stroke="#7bc5ff" strokeWidth={2} dot={false} />
          <ReferenceLine x={sample.timeS} stroke="#ff8648" strokeDasharray="2 3" />
          <ReferenceDot x={sample.timeS} y={sample[field][index]} r={4} fill="#ff8648" stroke="#1b2027" isFront />
        </LineChart>
      </ResponsiveContainer>
    </div>
    <p className="text-center text-xs text-muted-foreground">时间（s） · 点击或拖拽曲线实时拖动 3D 姿态</p>
  </figure>;
}
