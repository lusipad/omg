import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Download } from "lucide-react";
import { machinedStockState } from "@contracts/machined-part";
import { measureMachinedPart } from "@contracts/machining-spec";
import { machinedInertia } from "@contracts/machined-inertia";
import { compareCutSurfaces } from "@contracts/cut-accuracy";
import { packageKey, type DevicePackage } from "@contracts/twin-device";
import { deviceIdentity } from "@/lib/device-composition-view";
import { downloadFile, downloadJson } from "@/lib/download";
import { drawIsometric, plotHeight, plotWidth } from "./milo-stock-drawing";
import { Button } from "./ui/button";
import CutAccuracyView from "./CutAccuracy";

type Props = {
  parts: DevicePackage[]; part: DevicePackage; select: (key: string) => void;
  fitAxis?: (key: string) => void; fitRover?: (key: string) => void;
};

export default function MachinedLibrary({ parts, part, select, fitAxis, fitRover }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState("");
  const key = packageKey(part), record = part.machined!;
  const [, machine, revision] = deviceIdentity(record.machineKey);
  const { stock, tool, geometry, massKg, maxDepthMm, removedVolumeMm3 } = useMemo(() => measureMachinedPart(record), [record]);
  const inertia = useMemo(() => machinedInertia(record), [record]);
  const accuracy = useMemo(() => record.feed && compareCutSurfaces(geometry,
    Float32Array.from(record.feed.targetHeightsMm), Float32Array.from(record.heightsMm)), [record, geometry]);
  const filename = `${part.model}-${part.revision}`;

  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, plotWidth, plotHeight);
    drawIsometric(ctx, machinedStockState(part));
  }, [part]);

  async function execute(action: (partKey: string) => void | Promise<void>) {
    setError("");
    try { await action(key); }
    catch (cause) { setError((cause as Error).message); }
  }

  return <section aria-label="加工成品库" className="surface grid min-w-0 items-center gap-4 border-emerald-400/30 p-4 sm:p-5 lg:grid-cols-[17rem_1fr]">
    <figure className="mx-auto w-full max-w-[320px] rounded-lg border bg-background/70 pb-2">
      <canvas ref={canvas} width={2 * plotWidth} height={2 * plotHeight} className="w-full" role="img" aria-label="加工件终态高度图" />
      <figcaption className="text-center text-xs text-muted-foreground">仿真终态 · 高度放大 2 倍</figcaption>
    </figure>
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-semibold">加工成品库</h3>
        <select aria-label="已存加工件" value={key} className="h-10 min-w-0 max-w-full flex-1 basis-60 rounded-md border bg-background px-2 text-sm"
          onChange={e => { setError(""); select(e.target.value); }}>
          {parts.map(p => <option key={packageKey(p)} value={packageKey(p)}>{p.model} · {p.revision}</option>)}
        </select>
      </div>
      <div className="break-words text-sm leading-6">
        <p>{stock.model} · <strong className="text-emerald-300">净重 {(massKg * 1000).toFixed(3)} g</strong></p>
        <p className="text-xs text-muted-foreground">切深 {maxDepthMm.toFixed(4)} mm · 去料 {removedVolumeMm3.toFixed(3)} mm³ · 下游 BOM 计 1 件</p>
        <p className="text-xs text-muted-foreground">质心相对板中心 X / Y / Z · {inertia.centerMm.map(v => Number(v.toFixed(4))).join(" / ")} mm</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {fitRover && <Button size="sm" onClick={() => execute(fitRover)}>装到四驱车 <ArrowRight /></Button>}
        {fitAxis && <Button size="sm" variant="outline" onClick={() => execute(fitAxis)}>装到直线轴</Button>}
        <Button size="sm" variant="outline" onClick={() => downloadJson(part, filename + ".device.json")}><Download />成品设备包</Button>
        <Button size="sm" variant="outline" onClick={() => execute(async () => {
          const { machinedStl } = await import("@/lib/machined-stl");
          downloadFile(new Blob([machinedStl(part)], { type: "model/stl" }), filename + ".stl");
        })}><Download />导出 STL</Button>
      </div>
      {error && <p className="break-words text-sm text-destructive" role="alert">{error}</p>}
      <details className="break-words text-xs leading-5 text-muted-foreground">
        <summary className="cursor-pointer text-foreground">加工履历 · {machine} / {revision} · {tool.model}</summary>
        <p>{record.layoutId} / {record.resourceId} · {record.rpm} rpm · 刀具修订 {tool.revision} · 毛坯修订 {stock.revision}</p>
        <p>{record.feed ? "切削反力与动态减重" : "历史加工记录，按原始格高复装"} · 质心惯量 Ixx / Iyy / Izz（kg·m²）</p>
        <p className="font-mono">{inertia.inertiaKgM2.slice(0, 3).map(v => v.toExponential(5)).join(" / ")}</p>
        <p>装配仿真按余料的质心和完整惯量计算，碰撞仍按板件外包络。</p>
        <pre className="my-2 max-h-52 overflow-auto rounded border bg-background p-2">{record.program}</pre>
        <p>设备包保留安装面、网格、净重和来源。STL 使用毫米，底面 Z0。仅在对角共棱处留出 0.0005 mm 的局部间隙。</p>
      </details>
    </div>
    {accuracy && <details className="min-w-0 text-sm lg:col-span-full">
      <summary className="cursor-pointer">查看此修订的表面偏差 · RMS {Number((accuracy.rmsMm * 1000).toPrecision(4))} µm</summary>
      <CutAccuracyView key={key} geometry={geometry} accuracy={accuracy} />
    </details>}
  </section>;
}
