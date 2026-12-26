import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Crosshair, Pause, Play, StepBack, StepForward } from "lucide-react";
import fixture from "../../examples/plcopen-corner.json";
import { Button } from "./ui/button";
import "./FocusedBench.css";

const [start, corner, end] = fixture.path;
const modes = [
  { name: "Buffered", color: "#74c9fa", dash: "6 3", rows: fixture.buffered },
  { name: "Blending", color: "#ff8c54", dash: undefined, rows: fixture.blending },
].map(({ rows, ...style }) => {
  const samples = rows.map(([tick, x, y, vx, vy]) => ({
    tick, x, y, speed: Math.hypot(vx, vy), distance: Math.hypot(x - corner[0], y - corner[1]),
  }));
  const closest = samples.reduce((best, s) => s.distance < best.distance ||
    (s.distance === best.distance && s.speed < best.speed) ? s : best);
  return { ...style, samples, closest };
});
const endTick = Math.max(...modes.map(mode => mode.samples[mode.samples.length - 1].tick));
const maxSpeed = Math.max(...modes.map(mode => mode.samples.reduce((max, s) => Math.max(max, s.speed), 0)));
const width = 480, height = 238, left = 58, right = width - 16, top = 17, bottom = height - 34;
const ticksPerSecond = 35;
const gridColor = "#303948", labelColor = "#b1b9c7";

function makePlanPlot(zoom: boolean) {
  const cx = zoom ? corner[0] : (start[0] + end[0]) / 2;
  const cy = zoom ? corner[1] : (start[1] + end[1]) / 2;
  const scale = zoom
    ? (right - left) / (fixture.tolerance * 12)
    : Math.min((right - left) / (end[0] - start[0]), (bottom - top) / (end[1] - start[1])) * 0.91;
  const x = (value: number) => (left + right) / 2 + (value - cx) * scale;
  const y = (value: number) => (top + bottom) / 2 - (value - cy) * scale;
  const point = (px: number, py: number) => x(px).toFixed(3) + "," + y(py).toFixed(3);
  const step = zoom ? fixture.tolerance * 2 : 0.5;
  function ticks(min: number, max: number) {
    return Array.from({ length: Math.floor(max / step) - Math.ceil(min / step) + 1 },
      (_, i) => (Math.ceil(min / step) + i) * step);
  }
  return {
    x, y, path: fixture.path.map(([px, py]) => point(px, py)).join(" "),
    traces: modes.map(mode => mode.samples.map(s => point(s.x, s.y)).join(" ")),
    xTicks: ticks(cx - (right - left) / (2 * scale), cx + (right - left) / (2 * scale)),
    yTicks: ticks(cy - (bottom - top) / (2 * scale), cy + (bottom - top) / (2 * scale)),
  };
}
const fullPlot = makePlanPlot(false), cornerPlot = makePlanPlot(true);
const tickX = (tick: number) => left + (right - left) * tick / endTick;
const speedY = (speed: number) => bottom - (bottom - top) * speed / maxSpeed;
const speedLines = modes.map(mode => mode.samples.map(s =>
  tickX(s.tick).toFixed(3) + "," + speedY(s.speed).toFixed(3)).join(" "));

export default function PlcopenCornerReplay() {
  const [tick, setTick] = useState(modes[1].closest.tick);
  const [zoom, setZoom] = useState(true);
  const [rate, setRate] = useState(1);
  const [playback, setPlayback] = useState<{ from: number; since: number } | null>(null);
  const dragging = useRef(false);
  const clipId = useId();
  const plot = zoom ? cornerPlot : fullPlot;

  useEffect(() => {
    if (!playback) return;
    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - playback.since) / 1000;
      const current = Math.min(endTick, playback.from + Math.floor(elapsed * ticksPerSecond * rate));
      setTick(current);
      if (current === endTick) setPlayback(null);
    }, 1000 / ticksPerSecond);
    return () => clearInterval(timer);
  }, [playback, rate]);

  function seek(next: number) {
    setPlayback(null);
    setTick(Math.max(0, Math.min(endTick, Math.round(next))));
  }
  function togglePlayback() {
    if (playback) { setPlayback(null); return; }
    const from = tick === endTick ? 0 : tick;
    setTick(from);
    setPlayback({ from, since: performance.now() });
  }
  function seekFromChart(event: PointerEvent<SVGSVGElement>) {
    const svg = event.currentTarget, matrix = svg.getScreenCTM();
    if (!matrix) return;
    const cursor = svg.createSVGPoint();
    cursor.x = event.clientX; cursor.y = event.clientY;
    const x = cursor.matrixTransform(matrix.inverse()).x;
    seek((x - left) * endTick / (right - left));
  }
  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT") return;
    if (event.code === "Space" || event.key === " ") {
      if (tag === "BUTTON" || (tag === "INPUT" && (event.target as HTMLInputElement).type !== "range")) return;
      event.preventDefault();
      togglePlayback();
      return;
    }
    if (tag === "INPUT" && (event.target as HTMLInputElement).type !== "range") return;
    const step = event.shiftKey ? 5 : 1;
    if (event.key === "ArrowLeft") { event.preventDefault(); seek(tick - step); }
    else if (event.key === "ArrowRight") { event.preventDefault(); seek(tick + step); }
    else if (event.key === "Home") { event.preventDefault(); seek(0); }
    else if (event.key === "End") { event.preventDefault(); seek(endTick); }
  }

  return <section aria-label="PLCopen 过拐角回放" tabIndex={0} onKeyDown={handleKeyDown} className="min-w-0 space-y-3 focus-visible:outline-none">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold">30° 转角处，轨迹和速度有什么不同？</h2>
      <span className="text-xs text-muted-foreground">BlendingHigh 拐角公差 {fixture.tolerance} · 长度单位</span>
    </header>
    <div className="grid min-w-0 grid-cols-2 gap-2 sm:gap-4" role="group" aria-label="定位到最接近拐角的周期">
      {modes.map(mode => <button key={mode.name} type="button"
        className="surface flex min-w-0 flex-wrap items-center justify-between gap-2 p-3 text-left text-xs hover:border-primary/60 aria-pressed:border-primary aria-pressed:bg-primary/5 sm:gap-4 sm:p-4"
        aria-pressed={tick === mode.closest.tick}
        onClick={() => { seek(mode.closest.tick); setZoom(true); }}>
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <strong className="text-[14px] sm:text-base" style={{ color: mode.color }}>{mode.name}</strong>
          <span className="inline-flex items-center gap-1 text-muted-foreground"><Crosshair size={13} />第 {mode.closest.tick} 拍</span>
        </span>
        <span className="flex flex-wrap gap-x-5 gap-y-1 text-muted-foreground">
          <span>距拐角 <b className="mono text-foreground sm:text-base">{mode.closest.distance.toFixed(5)}</b></span>
          <span>路径速度 <b className="mono text-foreground sm:text-base">{mode.closest.speed.toFixed(5)}</b></span>
        </span>
      </button>)}
    </div>
    <div className="surface min-w-0 space-y-3 p-3 sm:p-4">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs" aria-label="曲线图例">
      <span className="inline-flex items-center gap-2"><i className="w-5 border-t border-dotted border-[#e9ede8]" />编程折线</span>
      {modes.map(mode => <span key={mode.name} className="inline-flex items-center gap-2">
        <i className="w-5 border-t-2" style={{ borderColor: mode.color, borderStyle: mode.dash ? "dashed" : "solid" }} />{mode.name}</span>)}
      <span className="text-muted-foreground sm:ml-auto">点击或拖拽速度曲线定位 · 空格 播放/暂停 · ←/→ 步进</span>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" type="button" className="h-9" onClick={togglePlayback}>{playback ? <Pause /> : <Play />}{playback ? "暂停" : "播放"}</Button>
      <select aria-label="回放倍率" className="h-9 rounded-md border bg-background px-2 text-xs" value={rate} onChange={e => {
        setRate(Number(e.target.value));
        if (playback) setPlayback({ from: tick, since: performance.now() });
      }}>
        {[0.5, 1, 2, 4].map(v => <option key={v} value={v}>{v}×</option>)}
      </select>
      <Button type="button" size="icon" variant="outline" aria-label="上一拍" disabled={tick === 0} onClick={() => seek(tick - 1)}><StepBack /></Button>
      <Button type="button" size="icon" variant="outline" aria-label="下一拍" disabled={tick === endTick} onClick={() => seek(tick + 1)}><StepForward /></Button>
      <output className="mono ml-auto text-xs sm:order-last"><b className="text-base text-primary">{tick}</b> / {endTick}</output>
      <input aria-label="回放周期" aria-valuetext={`第 ${tick} 拍`} type="range" min={0} max={endTick} step={1} value={tick}
        onChange={e => seek(Number(e.target.value))} className="focused-slider min-w-0 sm:flex-1" style={{ "--fill": `${tick * 100 / endTick}%` } as React.CSSProperties} />
    </div>
    <div className="grid min-w-0 gap-3 lg:grid-cols-2">
      <figure className="min-w-0 rounded-lg border bg-background/65 p-2">
        <figcaption className="flex min-h-8 flex-wrap items-center justify-between gap-2 px-1 text-sm font-semibold">
          XY 指令轨迹
          <Button type="button" size="sm" variant="outline" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
            {zoom ? "显示全程" : "放大拐角"}</Button>
        </figcaption>
        <svg viewBox={`0 0 ${width} ${height}`} className="block w-full" role="img" aria-label="编程折线与两种模式的 XY 指令轨迹">
          <defs><clipPath id={clipId}><rect x={left} y={top} width={right-left} height={bottom-top} /></clipPath></defs>
          <g className="text-[15px] sm:text-[11px]" fill={labelColor}>
            {plot.xTicks.map(n => <g key={n}><path d={`M ${plot.x(n)} ${top} V ${bottom}`} stroke={gridColor} />
              <text x={plot.x(n)} y={bottom+16} textAnchor="middle">{+n.toFixed(2)}</text></g>)}
            {plot.yTicks.map(n => <g key={n}><path d={`M ${left} ${plot.y(n)} H ${right}`} stroke={gridColor} />
              <text x={left-7} y={plot.y(n)+4} textAnchor="end">{+n.toFixed(2)}</text></g>)}
            <text x={left-8} y={top-4} textAnchor="end">Y</text><text x={right} y={height-2} textAnchor="end">X（长度单位）</text>
          </g>
          <g clipPath={`url(#${clipId})`} fill="none" strokeLinejoin="round">
            {modes.map((mode, i) => <polyline key={mode.name} points={plot.traces[i]} stroke={mode.color} strokeWidth={i ? 2.5 : 4} strokeDasharray={mode.dash} />)}
            <polyline points={plot.path} stroke="#e9ede8" strokeWidth="1.25" strokeDasharray="1 4" />
            <path d={`M ${plot.x(corner[0])-4} ${plot.y(corner[1])} h 8 m -4 -4 v 8`} stroke="#f6faf7" />
            {modes.map(mode => { const s = mode.samples[tick]; return s && <circle key={mode.name} cx={plot.x(s.x)} cy={plot.y(s.y)}
              r={mode.dash ? 6 : 3.5} stroke={mode.color} strokeWidth="2" fill={mode.dash ? "none" : mode.color} />; })}
          </g>
        </svg>
      </figure>
      <figure className="min-w-0 rounded-lg border bg-background/65 p-2">
        <figcaption className="flex min-h-8 flex-wrap items-center justify-between gap-2 px-1 text-sm font-semibold">路径速度
          <span className="text-xs font-normal text-muted-foreground">长度单位 / 周期</span></figcaption>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="block w-full cursor-crosshair touch-none select-none"
          role="img"
          aria-label="点击或拖拽速度曲线定位周期"
          onPointerDown={event => {
            dragging.current = true;
            try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* noop */ }
            seekFromChart(event);
          }}
          onPointerMove={event => { if (dragging.current) seekFromChart(event); }}
          onPointerUp={event => {
            dragging.current = false;
            try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* noop */ }
          }}
          onPointerCancel={() => { dragging.current = false; }}
        >
          <g className="text-[15px] sm:text-[11px]" fill={labelColor}>
            {[0, maxSpeed / 2, maxSpeed].map(speed => <g key={speed}><path d={`M ${left} ${speedY(speed)} H ${right}`} stroke={gridColor} />
              <text x={left-6} y={speedY(speed)+4} textAnchor="end">{+speed.toFixed(4)}</text></g>)}
            {[0, Math.floor(endTick / 2), endTick].map(n => <text key={n} x={tickX(n)} y={bottom+16} textAnchor="middle">{n}</text>)}
            <text x={right} y={height-2} textAnchor="end">周期</text>
          </g>
          {modes.map((mode, i) => <polyline key={mode.name} points={speedLines[i]} stroke={mode.color} fill="none" strokeWidth="2.5" strokeDasharray={mode.dash} />)}
          <path d={`M ${tickX(tick)} ${top} V ${bottom}`} stroke="#dce4df" strokeDasharray="2 3" />
          {modes.map(mode => { const s = mode.samples[tick]; return s && <circle key={mode.name} cx={tickX(tick)} cy={speedY(s.speed)}
            r={mode.dash ? 5 : 3} stroke={mode.color} strokeWidth="2" fill={mode.dash ? "none" : mode.color} />; })}
        </svg>
      </figure>
    </div>
    <div className="thin-scrollbar overflow-x-auto">
    <table className="w-full min-w-[310px] text-right text-xs tabular-nums sm:text-sm" aria-label="当前周期的指令读数">
      <thead className="border-b text-muted-foreground"><tr><th className="py-2 text-left">第 {tick} 拍</th><th>X</th><th>Y</th><th>路径速度</th><th>距拐角</th></tr></thead>
      <tbody>{modes.map(mode => {
        const s = mode.samples[tick];
        return <tr key={mode.name} className="border-b last:border-0">
          <th className="py-2 text-left" scope="row" style={{ color: mode.color }}>{mode.name}</th>
          {s ? <><td>{s.x.toFixed(4)}</td><td>{s.y.toFixed(4)}</td><td>{s.speed.toFixed(5)}</td><td>{s.distance.toFixed(5)}</td></>
            : <td colSpan={4} className="text-muted-foreground">此段回放已结束</td>}</tr>;
      })}</tbody>
    </table>
    </div>
    </div>
  </section>;
}
