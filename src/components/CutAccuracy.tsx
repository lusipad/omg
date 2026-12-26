import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Crosshair } from "lucide-react";
import type { CutAccuracy } from "@contracts/cut-accuracy";
import type { StockGeometry } from "@contracts/milo-stock";
import { Button } from "./ui/button";

const reading = (v: number) => v && Math.abs(v) < .001 ? v.toExponential(2) : String(Number(v.toPrecision(4)));
const length = (mm: number) => mm !== 0 && Math.abs(mm) < 1 ? `${reading(mm * 1000)} µm` : `${reading(mm)} mm`;
const signed = (mm: number) => (mm > 0 ? "+" : "") + length(mm);

export default function CutAccuracyView({ geometry, accuracy }: { geometry: StockGeometry; accuracy: CutAccuracy }) {
  const { columns, rows, cellSizeMm } = geometry;
  const { deltaMm, targetMm, maxExcessMm, maxGougeMm, peakPointMm } = accuracy;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pick, setPick] = useState<{ surface: CutAccuracy; index: number }>();
  const [focus, setFocus] = useState<number>();
  const peak = Math.floor(peakPointMm[0] / cellSizeMm) + columns * Math.floor(peakPointMm[1] / cellSizeMm);
  const index = pick?.surface === accuracy ? pick.index : peak;
  const col = index % columns, row = Math.floor(index / columns), delta = deltaMm[index];
  const x = (col + .5) * cellSizeMm, y = (row + .5) * cellSizeMm;
  const width = focus === undefined ? columns : Math.ceil(columns / 4), height = focus === undefined ? rows : Math.ceil(rows / 4);
  const left = Math.max(0, Math.min(columns - width, (focus ?? 0) % columns - Math.floor(width / 2)));
  const bottom = Math.max(0, Math.min(rows - height, Math.floor((focus ?? 0) / columns) - Math.floor(height / 2)));

  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const image = ctx.createImageData(columns, rows);
    const span = Math.max(maxExcessMm, maxGougeMm);
    for (let i = 0; i < deltaMm.length; i++) {
      // 反转图像行序，使左下角为工件原点。平方根色阶保留细小偏差。
      const at = ((rows - 1 - Math.floor(i / columns)) * columns + i % columns) * 4;
      const d = deltaMm[i];
      const k = span ? Math.sqrt(Math.abs(d) / span) : 0;
      const base = d || targetMm[i] ? 60 : 22;
      image.data[at] = base + (d > 0 ? 195 : -40) * k;
      image.data[at + 1] = base + 14 + (d > 0 ? 80 : 140) * k;
      image.data[at + 2] = base + 26 + (d > 0 ? -28 : 169) * k;
      image.data[at + 3] = 255;
    }
    ctx.putImageData(image, -left, bottom + height - rows);
  }, [columns, rows, deltaMm, targetMm, maxExcessMm, maxGougeMm, left, bottom, height, width]);

  function point(e: PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const c = left + Math.min(width - 1, Math.max(0, Math.floor((e.clientX - rect.left) * width / rect.width)));
    const r = bottom + Math.min(height - 1, Math.max(0, Math.floor((rect.bottom - e.clientY) * height / rect.height)));
    setPick({ surface: accuracy, index: r * columns + c });
  }

  if (!accuracy.comparedCells) return <p className="text-muted-foreground">刀具未触及工件，没有加工面可供对照。</p>;
  return <section aria-label="成品表面偏差" className="surface min-w-0 space-y-3 p-3 text-xs leading-5 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-base font-semibold">成品表面偏差</h3>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setFocus(focus === undefined ? index : undefined)}>
          {focus === undefined ? "选点放大 4×" : "显示全板"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => {
          setPick(undefined);
          if (focus !== undefined) setFocus(peak);
        }}><Crosshair />定位最大偏差</Button>
      </div>
    </div>
    <div className="grid min-w-0 items-center gap-4 md:grid-cols-[minmax(0,22rem)_1fr]">
      <figure className="mx-auto w-full min-w-0 max-w-[22rem]">
        <div className="relative overflow-hidden rounded-md border focus-within:border-primary">
          <canvas ref={canvas} width={width} height={height} role="slider" tabIndex={0}
            aria-label="成品偏差图，方向键选择格心" aria-valuemin={0} aria-valuemax={deltaMm.length - 1} aria-valuenow={index}
            aria-valuetext={`X ${x} mm，Y ${y} mm，偏差 ${signed(delta)}`}
            onPointerMove={e => { if (e.buttons === 1) point(e); }} onPointerDown={point} onKeyDown={e => {
              const next = { ArrowLeft: col > 0 ? index - 1 : index, ArrowRight: col < columns - 1 ? index + 1 : index,
                ArrowDown: Math.max(0, row - 1) * columns + col, ArrowUp: Math.min(rows - 1, row + 1) * columns + col,
                Home: 0, End: deltaMm.length - 1 }[e.key];
              if (next === undefined) return;
              e.stopPropagation();
              e.preventDefault();
              if (focus !== undefined && (next % columns < left || next % columns >= left + width ||
                  next < bottom * columns || next >= (bottom + height) * columns)) setFocus(next);
              setPick({ surface: accuracy, index: next });
            }}
            className="block h-auto w-full cursor-crosshair outline-none [image-rendering:pixelated]" />
          <span className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white ring-1 ring-black/80"
            style={{ left: `${100 * (col - left + .5) / width}%`, top: `${100 * (1 - (row - bottom + .5) / height)}%` }} />
        </div>
        <figcaption className="mt-1 flex flex-wrap justify-between gap-x-2 text-muted-foreground">
          <span>左下原点 · X → Y ↑</span><span className="text-cyan-300">− 多切</span>
          <span>灰色吻合</span><span className="text-orange-300">+ 余料</span>
        </figcaption>
      </figure>
      <div className="min-w-0 space-y-3">
        <div className="rounded-md border bg-background/50 p-2.5">
          <p className="flex flex-wrap justify-between gap-x-2 font-mono">
            <span>X {x} · Y {y} mm</span><strong>{signed(delta)}</strong>
          </p>
          <p className="mt-1 text-muted-foreground">指令 Z {length(targetMm[index])} · 加工 Z {length(targetMm[index] + delta)}</p>
        </div>
        <dl className="grid grid-cols-2 gap-3">
          {[
            ["表面偏差 RMS", length(accuracy.rmsMm)], ["指令 / 加工最大切深", length(accuracy.targetDepthMm) + " / " + length(accuracy.actualDepthMm)],
            ["最大余料", signed(maxExcessMm)], ["最大多切", signed(-maxGougeMm)],
            ["余料体积", reading(accuracy.excessVolumeMm3) + " mm³"], ["多切体积", reading(accuracy.gougeVolumeMm3) + " mm³"],
            ["指令半深处 X × Y 范围", accuracy.targetSpanMm.join(" × ") + " mm"],
            ["实切同深处 X × Y 范围", accuracy.actualSpanMm.join(" × ") + " mm"],
          ].map(([label, value]) => <div key={label} className="min-w-0">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words font-mono text-sm">{value}</dd>
          </div>)}
        </dl>
        <p>高度差超过 10 µm 的格心有 <strong className="text-primary">{accuracy.deviatingCells} / {accuracy.comparedCells}</strong> 个。</p>
        <p className="text-muted-foreground">终态反馈面减去同刀具的指令扫掠面。按任一侧切及的格心计算 RMS。网格间距 {cellSizeMm} mm，范围取格子外接矩形。壁缘格高差可能达到整层深度，不能直接当作尺寸公差。</p>
      </div>
    </div>
  </section>;
}
