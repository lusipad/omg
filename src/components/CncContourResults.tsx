import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AlertTriangle, Crosshair, Download, Pause, Play, SkipBack } from "lucide-react";
import { createFeedbackStockPlayback, MILO_STOCK } from "@contracts/milo-stock";
import { contourTraceCsv, type CncContourResult, type CncContourSample } from "@/lib/cnc-contour-runtime";
import { commandColor, contourStartIndex, contourTimeIndex, feedbackColor, fixedReading } from "@/lib/cnc-contour-display";
import { downloadBlob } from "@/lib/download";
import CncContourOverlay from "./CncContourOverlay";
import CncMachineDiagram from "./CncMachineDiagram";
import CncCutOutput, { type PartSave } from "./CncCutOutput";
import CncFeedLoads from "./CncFeedLoads";
import MachineConditions from "./MachineConditions";
import CncContourTraces from "./CncContourTraces";
import SpinResponse from "./SpinResponse";
import { Button } from "./ui/button";

const axisNames = ["X", "Y", "Z"];
const signed = (n: number) => (n >= .0005 ? "+" : "") + fixedReading(n);
const modeDescriptions: Record<string, string> = {
  G0: "快移定位",
  G1: "直线切削",
  G2: "顺时针圆弧切削",
  G3: "逆时针圆弧切削",
};

function isCuttingMode(mode?: string | null) {
  return mode === "G1" || mode === "G2" || mode === "G3";
}

export default function CncContourResults({ result, showConditions = true, onFinish }: {
  result: CncContourResult; showConditions?: boolean; onFinish?: PartSave;
}) {
  const { samples, plan, endS, spindle, cutting } = result;
  const [machineView, setMachineView] = useState(false);
  const [index, setIndex] = useState(() => contourStartIndex(result)), [playing, setPlaying] = useState(false), [rate, setRate] = useState(1);
  const sample = samples[index], currentS = useRef(sample.timeS);
  const geometry = cutting?.geometry ?? MILO_STOCK;
  const stock = useMemo(() => createFeedbackStockPlayback(cutting?.path ?? samples, geometry), [samples, geometry, cutting]);
  const frame = useMemo(() => stock.seek(sample.timeS), [stock, sample]);
  const load = cutting?.samples[index];
  const codeBoxRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const cuttingRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const seek = useCallback((time: number) => {
    setPlaying(false);
    const target = contourTimeIndex(samples, time);
    currentS.current = samples[target].timeS;
    setIndex(target);
  }, [samples]);

  const seekIndex = useCallback((nextIdx: number) => {
    setPlaying(false);
    const clamped = Math.max(0, Math.min(samples.length - 1, nextIdx));
    currentS.current = samples[clamped].timeS;
    setIndex(clamped);
  }, [samples]);

  const togglePlay = useCallback(() => {
    setPlaying(p => {
      if (!p && index === samples.length - 1) {
        currentS.current = 0;
        setIndex(0);
      }
      return !p;
    });
  }, [index, samples.length]);

  useEffect(() => {
    if (!playing) return;
    const start = performance.now(), origin = currentS.current;
    let handle = 0, lastPaint = -Infinity;
    function animate(now: number) {
      const time = Math.min(endS, origin + (now - start) * rate / 1000);
      if (now - lastPaint >= 35 || time >= endS) {
        lastPaint = now;
        const i = contourTimeIndex(samples, time); currentS.current = samples[i].timeS; setIndex(i);
      }
      if (time >= endS) setPlaying(false);
      else handle = requestAnimationFrame(animate);
    }
    handle = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(handle);
  }, [playing, rate, samples, endS]);

  const segmentByLine = useMemo(() => {
    const map = new Map<number, (typeof plan.plan.segments)[number]>();
    for (const s of plan.plan.segments) map.set(s.line, s);
    return map;
  }, [plan]);

  const maxCutting = useMemo<CncContourSample | null>(() => {
    let best: CncContourSample | null = null;
    for (const s of samples) {
      if (!isCuttingMode(s.mode)) continue;
      if (!best || s.errorMm > best.errorMm) best = s;
    }
    return best;
  }, [samples]);

  const maxGlobalSample = useMemo(() => samples[contourTimeIndex(samples, result.maxErrorTimeS)], [samples, result.maxErrorTimeS]);

  useEffect(() => {
    if (!sample.line) return;
    const container = codeBoxRef.current;
    const row = lineRefs.current.get(sample.line);
    if (!container || !row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < container.scrollTop) {
      container.scrollTop = Math.max(0, top - 8);
    } else if (bottom > container.scrollTop + container.clientHeight) {
      container.scrollTop = bottom - container.clientHeight + 8;
    }
  }, [sample.line]);

  const handleKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.code === "Space" || e.key === " ") {
      if (tag === "BUTTON" || (tag === "INPUT" && (e.target as HTMLInputElement).type !== "range")) return;
      e.preventDefault();
      togglePlay();
      return;
    }
    if (tag === "INPUT" && (e.target as HTMLInputElement).type !== "range") return;
    const step = e.shiftKey ? 10 : 1;
    if (e.key === "ArrowLeft") { e.preventDefault(); seekIndex(index - step); }
    else if (e.key === "ArrowRight") { e.preventDefault(); seekIndex(index + step); }
    else if (e.key === "Home") { e.preventDefault(); seekIndex(0); }
    else if (e.key === "End") { e.preventDefault(); seekIndex(samples.length - 1); }
  };

  const segment = sample.line ? segmentByLine.get(sample.line) : undefined;
  const arc = segment?.arc, radial = arc ? Math.hypot(sample.actualMm[0] - arc.centerMm[0], sample.actualMm[1] - arc.centerMm[1]) - arc.radiusMm : undefined;
  const lines = useMemo(() => result.program.split(/\r\n|\r|\n/), [result.program]);
  const isRapid = sample.mode === "G0";
  const isCut = isCuttingMode(sample.mode);
  const atMaxCut = !!maxCutting && Math.abs(sample.timeS - maxCutting.timeS) < 1e-6;
  const atMaxGlobal = Math.abs(sample.timeS - result.maxErrorTimeS) < 1e-6;

  return <section
    className="col-span-full min-w-0 space-y-3 focus-visible:outline-none"
    aria-label="三轴加工反馈结果"
    tabIndex={0}
    onKeyDown={handleKeyDown}
  >
    <div className="surface space-y-2 p-2.5 sm:px-4 sm:py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={togglePlay}>
          {playing ? <Pause size={14} /> : <Play size={14} />}{playing ? "暂停加工回放" : "播放加工回放"}
        </Button>
        <Button type="button" size="sm" variant="ghost" title="回到起点" aria-label="回到起点" onClick={() => seek(0)}><SkipBack size={15} /></Button>
        <select aria-label="加工回放倍率" className="h-8 rounded border bg-background px-1.5 text-xs" value={rate} onChange={e => setRate(Number(e.target.value))}>
          {[.5, 1, 2, 4].map(r => <option key={r} value={r}>{r}×</option>)}
        </select>
        <output aria-label="轮廓当前时刻" className="mono whitespace-nowrap text-xs text-primary sm:text-sm">{sample.timeS.toFixed(3)} / {endS.toFixed(3)} s</output>
        {cutting && <Button size="sm" variant="outline" onClick={() => cuttingRef.current?.scrollIntoView({ block: "start" })}>负载与成品</Button>}
        <input aria-label="轮廓回放时间" aria-valuetext={sample.timeS.toFixed(3) + " 秒"} className="h-6 w-full cursor-pointer accent-primary sm:min-w-0 sm:flex-1" type="range" min="0" max={endS} step="any"
          value={sample.timeS} onChange={e => seek(e.target.valueAsNumber)} onKeyDown={e => {
            const delta = e.shiftKey ? 10 : 1;
            const next = e.key === "ArrowLeft" || e.key === "ArrowDown" ? index - delta : e.key === "ArrowRight" || e.key === "ArrowUp" ? index + delta : undefined;
            if (next !== undefined) { e.preventDefault(); e.stopPropagation(); seekIndex(next); }
          }} />
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {maxCutting && (
            <Button
              type="button"
              variant={atMaxCut ? "secondary" : "outline"}
              size="sm"
              aria-pressed={atMaxCut}
              aria-label="定位切削段最大跟随误差"
              title="仅统计 G1/G2/G3 切削段的刀尖最大跟随误差，不含 G0 快移"
              className="h-auto min-h-8 max-w-full flex-wrap gap-y-1 py-1"
              onClick={() => seek(maxCutting.timeS)}
            >
              <Crosshair className="text-emerald-400" />
              <span>切削段最大误差</span>
              <span className="mono">{maxCutting.errorMm.toFixed(4)} mm</span>
            </Button>
          )}
          <Button
            type="button"
            variant={atMaxGlobal ? "secondary" : "outline"}
            size="sm"
            aria-pressed={atMaxGlobal}
            aria-label="定位最大误差"
            title="全程最大跟随误差，包含快移与终点保持"
            className="h-auto min-h-8 max-w-full flex-wrap gap-y-1 py-1"
            onClick={() => seek(result.maxErrorTimeS)}
          >
            <Crosshair className="text-primary" />
            <span>全程最大误差{maxGlobalSample?.mode === "G0" ? "（G0）" : ""}</span>
            <span className="mono">{result.maxErrorMm.toFixed(4)} mm</span>
          </Button>
        </div>
        <span className="hidden text-[11px] text-muted-foreground sm:inline">空格 播放/暂停 · ←/→ 单步微调 · 曲线可拖拽刷选</span>
      </div>
    </div>

    <div ref={viewRef} className="grid min-w-0 items-start gap-3 lg:grid-cols-[minmax(0,1.85fr)_minmax(20rem,1fr)]">
      <div className="min-w-0 space-y-2">
        {result.setup && <div className="flex gap-2">
          <Button size="sm" aria-pressed={!machineView} variant={machineView ? "outline" : "secondary"} onClick={() => setMachineView(false)}>刀尖与毛坯</Button>
          <Button size="sm" aria-pressed={machineView} variant={machineView ? "secondary" : "outline"} onClick={() => setMachineView(true)}>整机联动</Button>
        </div>}
        {machineView && result.setup ? <div className="mx-auto max-w-[640px] space-y-2">
          <CncMachineDiagram installed={{ x: true, y: true, z: true, frame: true, fixture: true, spindle: true, control: true }}
            positionMm={sample.actualMm} geometry={geometry} frame={frame} spindleAngleRad={load?.angleRad}
            jawThicknessMm={result.setup.hardware.fixture?.jawThicknessMm} />
          <p className="text-xs text-muted-foreground">工件坐标反馈 · X 向进给，Y 工作台反向移动，Z 主轴升降。示意图不用于碰撞校验。</p>
        </div> : <CncContourOverlay {...{ samples, index, frame }} spindleAngleRad={load?.angleRad} />}
      </div>
      <aside className="surface min-w-0 space-y-3 p-3 text-xs sm:p-4">
        <header className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold">三轴加工反馈</h3>
            <Button type="button" variant="outline" size="sm" onClick={() => downloadBlob("\uFEFF" + contourTraceCsv(result), result.machineName + "-三轴轨迹.csv", "text/csv;charset=utf-8")}>
              <Download size={15} />导出三轴轨迹 CSV
            </Button>
          </div>
          <p className="break-words leading-5 text-muted-foreground">{result.machineName}（修订 {result.machineRevision}） · 程序 {result.programEndS.toFixed(3)} s · 终点保持 {(endS - result.programEndS).toFixed(2)} s</p>
          {load && <p className="font-mono text-emerald-300">主轴 {load.rpm.toFixed(1)} rpm · 切削 {load.powerW.toFixed(2)} W</p>}
          {result.setup?.hardware.clamp && <p className="leading-5 text-muted-foreground">
            Y 轴移动质量 {(load?.yMovingMassKg ?? result.setup.movingMassKg[1]).toFixed(load ? 6 : 3)} kg · 夹紧准备 {result.setup.hardware.clamp.timeMs.toFixed(2)} ms（另计）
          </p>}
          {(result.motor ? [result.motor] : result.motors).map((motor, i) => (
            <p key={i} className="break-words leading-5 text-muted-foreground">
              {result.motor ? "X、Y、Z" : axisNames[i]} 轴 · {motor.manufacturer} · {motor.model}（修订 {motor.revision}）
            </p>
          ))}
          {!result.motor && <p className="text-amber-300">各轴电机修订不同，可导出轨迹 CSV。原生 Modelica ZIP 仅支持三轴共用同一电机修订。</p>}
        </header>

        <div className="space-y-2 rounded-md border bg-background/60 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">当前刀尖跟随误差</span>
            <span
              aria-label="当前运动段类型"
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                isRapid
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                  : isCut
                    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                    : "border-border bg-muted/60 text-muted-foreground"
              }`}
            >
              {isRapid ? "快移段 G0" : isCut ? `切削段 ${sample.mode} · ${modeDescriptions[sample.mode!] ?? "切削"}` : "程序结束保持"}
            </span>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
            <dd aria-label="当前刀尖跟随误差" className={`mono text-xl font-semibold ${isRapid ? "text-amber-300" : "text-primary"}`}>
              {sample.errorMm.toFixed(4)} mm
            </dd>
            {radial !== undefined && (
              <span className="text-muted-foreground">XY 径向偏差 <b className="mono text-foreground">{signed(radial)} mm</b></span>
            )}
          </div>
          {isRapid && (
            <div role="note" className="flex flex-wrap items-start justify-between gap-1.5 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-1.5 text-[11px] leading-4 text-amber-200">
              <span className="inline-flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-300" />
                <span>快移段跟随误差不直接作为圆槽尺寸误差依据。</span>
              </span>
              {maxCutting && (
                <button type="button" className="shrink-0 font-medium text-amber-300 underline hover:text-amber-100" onClick={() => seek(maxCutting.timeS)}>
                  跳至切削最大误差
                </button>
              )}
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="flex flex-wrap items-center justify-between gap-1 font-semibold">
            <span>G 代码程序行联动</span>
            <select aria-label="定位程序块" className="h-7 max-w-[12rem] rounded border bg-background px-1 font-normal" value={sample.line ?? ""} onChange={e => {
              const chosen = plan.plan.segments.find(s => s.line === Number(e.target.value));
              seek(chosen ? (chosen.startS + chosen.endS) / 2 : endS);
            }}>
              {plan.plan.segments.map(s => <option key={s.line} value={s.line}>第 {s.line} 行 · {s.mode}</option>)}<option value="">程序结束保持</option>
            </select>
          </label>
          <div ref={codeBoxRef} className="thin-scrollbar relative max-h-36 overflow-y-auto rounded border bg-background/70 p-1 font-mono text-[11px]" role="listbox" aria-label="G 代码程序行列表">
            {lines.map((text, idx) => {
              const lineNo = idx + 1;
              const seg = segmentByLine.get(lineNo);
              const active = sample.line === lineNo;
              return (
                <button
                  key={lineNo}
                  ref={el => { if (el) lineRefs.current.set(lineNo, el); else lineRefs.current.delete(lineNo); }}
                  type="button"
                  role="option"
                  aria-selected={active}
                  disabled={!seg}
                  onClick={() => { if (seg) seek((seg.startS + seg.endS) / 2); }}
                  className={`flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left transition-colors ${
                    active
                      ? isRapid
                        ? "bg-amber-500/20 text-amber-100 ring-1 ring-amber-400/60"
                        : "bg-primary/20 text-foreground ring-1 ring-primary/60"
                      : seg
                        ? "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                        : "cursor-default text-muted-foreground/50"
                  }`}
                >
                  <span className="w-6 shrink-0 select-none text-right opacity-65">{lineNo}</span>
                  <span className="min-w-0 flex-1 truncate">{text || " "}</span>
                  {seg && <span className={`shrink-0 text-[10px] ${seg.mode === "G0" ? "text-amber-300/90" : "text-emerald-400/90"}`}>{seg.mode}</span>}
                </button>
              );
            })}
          </div>
          {!sample.line && <code className="block break-all rounded bg-background/65 px-2 py-1 font-mono text-[11px] text-muted-foreground">当前时刻：保持终点指令</code>}
        </div>

        <table aria-label="当前三轴位置与同刻误差" className="w-full table-fixed border-collapse text-right tabular-nums">
          <caption className="pb-1.5 text-left font-semibold">工件坐标 <span className="font-normal text-muted-foreground">mm</span></caption>
          <thead className="border-b text-muted-foreground"><tr><th className="w-[13%] py-1 text-left font-normal">轴</th>
            <th style={{ color: commandColor }} className="font-normal">指令</th><th style={{ color: feedbackColor }} className="font-normal">仿真反馈</th><th className="font-normal">反馈−指令</th></tr></thead>
          <tbody>{axisNames.map((axis, i) => <tr key={axis} className="border-b last:border-0">
            <th className="py-1.5 text-left font-semibold">{axis}</th>
            <td aria-label={axis + " 轴指令位置"}>{fixedReading(sample.commandMm[i])}</td><td aria-label={axis + " 轴反馈位置"}>{fixedReading(sample.actualMm[i])}</td>
            <td>{signed(sample.followingErrorMm[i])}</td></tr>)}</tbody>
        </table>

        <div className="space-y-1.5 border-t pt-2">
          <dl className="space-y-1.5 tabular-nums">
            {maxCutting && (
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <dt>切削段最大跟随误差</dt>
                <dd>
                  <button type="button" className="text-emerald-300 hover:underline" onClick={() => seek(maxCutting.timeS)}>
                    {maxCutting.errorMm.toFixed(4)} mm @ {maxCutting.timeS.toFixed(3)} s
                  </button>
                </dd>
              </div>
            )}
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <dt>全程最大跟随误差</dt>
              <dd>
                <button type="button" className="text-primary hover:underline" onClick={() => seek(result.maxErrorTimeS)}>
                  {result.maxErrorMm.toFixed(4)} mm @ {result.maxErrorTimeS.toFixed(3)} s
                </button>
              </dd>
            </div>
            <div className="flex justify-between gap-1"><dt>全程均方根（RMS）</dt><dd>{result.rmsErrorMm.toFixed(4)} mm</dd></div>
          </dl>
          <p className="text-[11px] leading-relaxed text-muted-foreground">跟随误差取同刻两刀尖的三维距离。全程指标按采样统计，含快移和终点保持，RMS 按时间加权。</p>
        </div>

        <dl className="space-y-1.5 border-t pt-2 tabular-nums">
          <div className="flex justify-between gap-1"><dt>反馈去料体积</dt><dd aria-label="反馈去料体积">{frame.removedVolumeMm3.toFixed(1)} mm³</dd></div>
          <div className="flex justify-between gap-1"><dt>反馈最大切深</dt><dd aria-label="反馈最大切深">{frame.maxDepthMm.toFixed(3)} mm</dd></div>
        </dl>
      </aside>
    </div>
    <p className="text-xs leading-5 text-muted-foreground">毛坯 {geometry.widthMm} × {geometry.heightMm} × {geometry.thicknessMm} mm，顶面 Z0。Ø{geometry.toolDiameterMm} mm 平底刀按反馈采样间的直线扫掠 {geometry.cellSizeMm} mm 网格。{cutting ? "夹紧与预起转时间另计。" : "几何预演包含料内快移，不生成成品。"}</p>
    {cutting && <div ref={cuttingRef} className="scroll-mt-16 space-y-3">
      <CncFeedLoads result={result} index={index} seek={seekIndex} />
      <CncCutOutput cut={cutting} index={index} onFinish={onFinish} seek={i => {
      if (i === samples.length - 1) setMachineView(false);
      seekIndex(i);
      viewRef.current?.scrollIntoView({ block: "start" });
    }} /></div>}
    {showConditions && result.setup && <MachineConditions {...result.setup} />}
    {spindle && (
      <section aria-label="主轴空载试转" className="surface min-w-0 space-y-3 p-3 sm:p-4" onKeyDown={event => event.stopPropagation()}>
        <div className="space-y-1 text-xs leading-5 text-muted-foreground">
          <h3 className="text-base font-semibold text-foreground">主轴空载试转</h3>
          <p className="break-words">{spindle.manufacturer} · {spindle.model}（修订 {spindle.revision}） · 主轴总成 {spindle.massKg.toFixed(3)} kg · Z 轴移动质量 {spindle.zMovingMassKg.toFixed(3)} kg</p>
          <p>q 轴恒压 {spindle.voltageV} V，独立试转 0–500 ms。游标独立于加工回放，未计切削反力。{spindle.motorMassAssumed && "主轴电机质量使用试算值。"}</p>
        </div>
        <SpinResponse samples={spindle.samples} name={`${spindle.model}-${spindle.revision}-主轴空载试转`} />
      </section>
    )}
    <CncContourTraces result={result} index={index} seek={seek} />
  </section>;
}
