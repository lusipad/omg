import { useEffect, useMemo, useRef, useState } from "react";
import { ChartNoAxesCombined, Loader2 } from "lucide-react";
import { CUT_FORCE } from "@contracts/cutting-process";
import { compareCncLoads, type CncContourResult } from "@/lib/cnc-contour-runtime";
import { fixedReading } from "@/lib/cnc-contour-display";
import { Button } from "./ui/button";
import CutAccuracyView from "./CutAccuracy";

const axes = ["X", "Y", "Z"];
const colors = ["#79d7ff", "#ffb861", "#61e3bb"];
const channels = { force: "反力 (N)", current: "电流 (A)", torque: "转矩 (mN·m)" };
type Contrast = Awaited<ReturnType<typeof compareCncLoads>>;
type Props = { result: CncContourResult; index: number; seek: (i: number) => void };

function Comparison({ data }: { data: Contrast }) {
  return <div className="space-y-3" aria-label="载荷对照结果" role="region">
    <div className="grid gap-2 md:grid-cols-3">
      {([["固定质量 · 无反力", data.fixed], ["只减重", data.massOnly], ["反力和减重", data.coupled]] as const).map(([name, row]) =>
        <div key={name} className="rounded-lg border bg-background/50 p-3">
          <strong className={row === data.coupled ? "text-primary" : ""}>{name}</strong>
          <p className="my-1 font-mono text-base">{(row.massKg * 1000).toFixed(5)} g</p>
          <p>去料 {row.removedVolumeMm3.toFixed(4)} mm³</p>
          <p>余料 {row.excessVolumeMm3.toFixed(4)} · 多切 {row.gougeVolumeMm3.toFixed(4)} mm³</p>
          <p>表面偏差 RMS {(row.rmsMm * 1000).toFixed(3)} µm</p>
        </div>)}
    </div>
    <p className="break-words text-emerald-300">只减重相对固定质量，Y 轴最大位置差 {(data.mass.positionMm[1] * 1000).toFixed(4)} µm，电流差 {(data.mass.currentA[1] * 1e6).toFixed(3)} µA。</p>
    <p>加入切削反力后，相对只减重工况的最大绝对差</p>
    <div className="grid gap-2 sm:grid-cols-3">
      {axes.map((axis, k) => <div key={axis} className="rounded-md border p-2.5 font-mono">
        <strong style={{ color: colors[k] }}>{axis} 轴</strong> · {(data.force.positionMm[k] * 1000).toFixed(3)} µm
        <p>{(data.force.currentA[k] * 1000).toFixed(3)} mA · {(data.force.torqueNm[k] * 1000).toFixed(4)} mN·m</p>
      </div>)}
    </div>
    <p className="text-muted-foreground">三次试算使用同一套装机、刀具、毛坯与程序，各自按实际反馈去料。逐时刻对照后分别取峰值。只有完整耦合结果可保存为成品。</p>
  </div>;
}

export default function CncFeedLoads({ result, index, seek }: Props) {
  const cut = result.cutting!, step = cut.samples[index], sample = result.samples[index];
  const [tab, setTab] = useState("进给响应");
  const [channel, setChannel] = useState<keyof typeof channels>("force");
  const [contrast, setContrast] = useState<Contrast>();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), [result]);

  async function compare() {
    const controller = new AbortController();
    running.current = controller;
    setBusy(true); setError("");
    try { setContrast(await compareCncLoads(result, controller.signal)); }
    catch (cause) { if (!controller.signal.aborted) setError((cause as Error).message); }
    finally { if (running.current === controller) setBusy(false); }
  }

  const chart = useMemo(() => {
    const values = result.samples.map((s, i) => channel === "force" ? cut.samples[i].forceN
      : channel === "current" ? s.axisCurrentA : s.axisTorqueNm.map(v => v * 1000));
    const max = values.reduce((m, row) => Math.max(m, Math.abs(row[0]), Math.abs(row[1]), Math.abs(row[2])), 0);
    return { max, lines: axes.map((_, k) => values.map((v, i) =>
      `${(result.samples[i].timeS / result.endS * 700).toFixed(2)},${(65 - v[k] * 60 / (max || 1)).toFixed(2)}`).join(" ")) };
  }, [result, cut, channel]);
  return <section className="surface min-w-0 space-y-3 p-3 text-xs leading-5 sm:p-4" aria-label="进给载荷与精度">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-base font-semibold"><ChartNoAxesCombined className="size-4 text-primary" />三轴进给与成品精度</h3>
      <div className="flex flex-wrap gap-1.5">
        {["进给响应", "载荷对照", "表面偏差"].map(name => <Button type="button" key={name} size="sm"
          className="px-2" variant={tab === name ? "secondary" : "outline"} aria-pressed={tab === name} onClick={() => {
            setTab(name);
            if (name === "载荷对照" && !contrast && !busy) void compare();
          }}>{name}</Button>)}
      </div>
    </div>
    {tab === "进给响应" && <>
      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <select aria-label="进给观测量" value={channel} onChange={e => setChannel(e.target.value as keyof typeof channels)}
              className="h-8 rounded border bg-background px-1.5 text-xs">
              {Object.entries(channels).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
            </select>
            <span className="font-mono text-muted-foreground">±{Number(chart.max.toPrecision(4))} · {sample.timeS.toFixed(3)} s</span>
          </div>
          <svg viewBox="0 0 700 130" className="block h-32 w-full rounded-md bg-background/80" preserveAspectRatio="none"
            role="img" aria-label={`三轴${channels[channel]}曲线`}>
            {[5, 35, 65, 95, 125].map(y => <path key={y} d={`M0 ${y}H700`} stroke="currentColor" strokeOpacity={y === 65 ? .4 : .12} />)}
            {chart.lines.map((points, k) => <polyline key={k} points={points} fill="none" stroke={colors[k]} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />)}
            <path d={`M${sample.timeS / result.endS * 700} 0V130`} stroke="white" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          </svg>
          <input type="range" min="0" max={result.samples.length - 1} value={index} aria-label="载荷同步游标"
            aria-valuetext={`${sample.timeS.toFixed(3)} 秒`} className="h-6 w-full accent-primary" onChange={e => seek(e.target.valueAsNumber)} />
        </div>
        <div className="min-w-0 space-y-3">
          <table className="w-full table-fixed text-right tabular-nums">
            <thead className="text-muted-foreground"><tr><th className="w-7 text-left">轴</th><th>反力 N</th><th>电流 A</th><th>转矩 mN·m</th></tr></thead>
            <tbody>{axes.map((axis, k) => <tr key={axis} className="border-t font-mono">
              <th className="py-1.5 text-left" style={{ color: colors[k] }}>{axis}</th>
              <td>{fixedReading(step.forceN[k])}</td><td>{fixedReading(sample.axisCurrentA[k], 4)}</td><td>{fixedReading(sample.axisTorqueNm[k] * 1000)}</td>
            </tr>)}</tbody>
          </table>
          <div className="rounded-lg border border-emerald-400/20 bg-emerald-400/5 p-2.5">
            <p className="flex flex-wrap justify-between gap-x-2"><span>工件余重</span><strong className="font-mono text-emerald-300">{(step.stockMassKg * 1000).toFixed(4)} g</strong></p>
            <p className="flex flex-wrap justify-between gap-x-2"><span>累计减重</span><span className="font-mono">{((cut.stock.massKg - step.stockMassKg) * 1000).toFixed(4)} g</span></p>
            <p className="flex flex-wrap justify-between gap-x-2"><span>Y 轴移动质量</span><span className="font-mono">{step.yMovingMassKg.toFixed(6)} kg</span></p>
          </div>
        </div>
      </div>
      <p>反力绝对峰值 X / Y / Z · <strong className="font-mono">{cut.peakForceN.map(n => n.toFixed(3)).join(" / ")} N</strong></p>
      <p className="text-muted-foreground">按工件坐标投影，各轴反力与对应进给速度反向。试算系数 XY 为 {CUT_FORCE.planar}、Z 为 {CUT_FORCE.axial}。每 1 ms 和程序段端点更新，曲线每 10 ms 及段端点采样。减重只扣除 Y 轴所载工件已切掉的部分。</p>
    </>}
    {tab === "表面偏差" && <CutAccuracyView geometry={cut.geometry} accuracy={cut.accuracy} />}
    {tab === "载荷对照" && (contrast ? <Comparison data={contrast} /> : busy ?
      <div role="status" className="flex flex-wrap items-center gap-2"><Loader2 className="size-4 animate-spin" />
        正在复算固定质量和只减重两种工况…<Button size="sm" variant="ghost" onClick={() => running.current?.abort()}>取消对照</Button></div>
      : <div className="flex flex-wrap items-center gap-2">{error && <p role="alert">{error}</p>}<Button size="sm" onClick={compare}>重新对照</Button></div>)}
  </section>;
}
