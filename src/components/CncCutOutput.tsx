import { useMemo, useState } from "react";
import { Crosshair, PackagePlus, ScanEye } from "lucide-react";
import { createMachinedPart } from "@contracts/machined-part";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import type { CncContourResult } from "@/lib/cnc-contour-runtime";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export type PartSave = { workspace: TwinWorkspace; save: (workspace: TwinWorkspace, partKey: string) => void };
type Props = {
  cut: NonNullable<CncContourResult["cutting"]>; index: number; seek: (i: number) => void; onFinish?: PartSave;
};

export default function CncCutOutput({ cut, index, seek, onFinish }: Props) {
  const { stock, tool, samples, record } = cut;
  const [name, setName] = useState(`${stock.material.name}加工板`);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const now = samples[index], end = samples.at(-1)!.timeS;
  const curve = useMemo(() => {
    const bins = new Float64Array(500);
    for (const s of samples) {
      const bin = Math.min(499, Math.floor(500 * s.timeS / end));
      bins[bin] = Math.max(bins[bin], s.powerW);
    }
    return Array.from(bins, (v, i) => `${i},${(48 - 46 * v / cut.availablePowerW).toFixed(2)}`).join(" ");
  }, [samples, end, cut.availablePowerW]);
  function save() {
    if (!onFinish || !record) return;
    try {
      const part = createMachinedPart(onFinish.workspace, name, record);
      onFinish.save(part.workspace, part.partKey);
      setStatus(`${name.trim()} 已入库，装配时按一件成品计。`);
      setError("");
    } catch (cause) { setError((cause as Error).message); }
  }
  return <section aria-label="切削负载与成品" className="surface min-w-0 space-y-3 p-3 text-xs leading-5 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-base font-semibold">主轴切削负载</h3>
      <span className="text-muted-foreground">{tool.model} · {stock.model}</span>
    </div>
    <div className="grid min-w-0 items-center gap-4 lg:grid-cols-2">
      <div className="min-w-0">
        <div className="flex flex-wrap justify-between gap-x-2 font-mono">
          <span className="text-primary">切削 {now.powerW.toFixed(2)} W</span>
          <span className="text-muted-foreground">可用 {cut.availablePowerW.toFixed(2)} W</span>
        </div>
        <svg viewBox="0 0 499 50" preserveAspectRatio="none" className="mt-1 block h-20 w-full rounded-md bg-background/80"
          role="img" aria-label="主轴切削功率随加工时间变化">
          {[2, 25, 48].map(y => <path key={y} d={`M0 ${y}H499`} stroke="currentColor" strokeOpacity=".15" strokeDasharray="4 4" />)}
          <polygon points={`0,50 ${curve} 499,50`} fill="currentColor" className="text-primary" fillOpacity=".2" />
          <polyline points={curve} fill="none" stroke="currentColor" className="text-primary" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          <path d={`M${499 * now.timeS / end} 0V50`} stroke="#65e5c3" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
          <span>{now.timeS.toFixed(3)} / {end.toFixed(3)} s</span>
          <Button size="sm" variant="ghost" title="定位离功率峰值最近的回放帧" onClick={() => seek(cut.peakIndex)}>
            <Crosshair />峰值 {cut.peakPowerW.toFixed(2)} W · {cut.peakTimeS.toFixed(3)} s
          </Button>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {[
          ["主轴反馈", `${now.rpm.toFixed(1)} rpm`], ["q 轴电流", `${now.currentA.toFixed(3)} A`],
          ["切削转矩", `${now.torqueNm.toFixed(4)} N·m`], ["去料速率", `${now.rateMm3S.toFixed(2)} mm³/s`],
          ["累计去料", `${now.removedVolumeMm3.toFixed(2)} mm³`], ["主轴预起转", `${(cut.rampS * 1000).toFixed(2)} ms`],
        ].map(([key, value]) => <div key={key} className="min-w-0"><dt className="text-muted-foreground">{key}</dt>
          <dd className="break-words font-mono text-sm">{value}</dd></div>)}
      </dl>
    </div>
    <p className="text-muted-foreground">按新增去料量与 {stock.material.energyJMm3} J/mm³ 试算比能估算功率，按 50 ms 平滑。由切削转矩和刀具半径折算刃口力，再按进给方向反馈到各轴。</p>
    {record ? <div className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <strong className="text-sm text-emerald-300">终态净重 {(cut.massKg * 1000).toFixed(3)} g</strong>
        <span>去料 {cut.removedVolumeMm3.toFixed(2)} mm³</span>
        <span>最深 {cut.maxDepthMm.toFixed(3)} mm</span>
        <span>切削功 {cut.energyJ.toFixed(2)} J</span>
        <Button size="sm" variant="outline" onClick={() => seek(samples.length - 1)}><ScanEye />查看终态</Button>
      </div>
      {onFinish && <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="成品型号" maxLength={160} className="min-w-0 flex-1 basis-44 sm:max-w-72" value={name}
          onChange={e => { setName(e.target.value); setStatus(""); setError(""); }} />
        <Button onClick={save}><PackagePlus />保存加工成品</Button>
        <span role="status" className="break-all text-muted-foreground">{status || "按加工终态入库，回放进度不影响成品。"}</span>
        {error && <p role="alert" className="text-destructive">{error}</p>}
      </div>}
    </div> : <p role="status" className="border-t pt-3 text-amber-300">本次刀具未切去材料。请核对工件零点和程序切深，空走无法生成成品。</p>}
  </section>;
}
