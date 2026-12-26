import type { StockGeometry } from "./milo-stock";

export interface CutAccuracy {
  /** 格心高度以毛坯顶面为零，正偏差表示实际表面较高，仍有余料。 */
  targetMm: Float32Array;
  deltaMm: Float32Array;
  comparedCells: number;
  deviatingCells: number;
  targetSpanMm: [number, number];
  actualSpanMm: [number, number];
  rmsMm: number;
  maxExcessMm: number;
  maxGougeMm: number;
  excessVolumeMm3: number;
  gougeVolumeMm3: number;
  peakPointMm: [number, number];
  targetDepthMm: number;
  actualDepthMm: number;
}

export function compareCutSurfaces(geometry: StockGeometry, target: Float32Array, actual: Float32Array): CutAccuracy {
  const { columns, rows, cellSizeMm, thicknessMm } = geometry;
  if (target.length !== columns * rows || actual.length !== target.length) throw new Error("指令面和反馈面必须使用相同的毛坯网格。");
  const deltaMm = new Float32Array(target.length), bottom = Math.fround(-thicknessMm);
  let comparedCells = 0, deviatingCells = 0, squared = 0, excess = 0, gouge = 0, peak = 0;
  let targetDepthMm = 0, actualDepthMm = 0, maxExcessMm = 0, maxGougeMm = 0;
  for (let i = 0; i < target.length; i++) {
    const a = target[i], b = actual[i];
    if (!(a >= bottom && a <= 0 && b >= bottom && b <= 0)) throw new Error("指令面或反馈面的格高超出毛坯范围。");
    if (a === 0 && b === 0) continue;
    const delta = b - a;
    if (Math.abs(delta) > 0.01) deviatingCells++;
    deltaMm[i] = delta;
    if (!comparedCells || Math.abs(delta) > Math.max(maxExcessMm, maxGougeMm)) peak = i;
    comparedCells++;
    squared += delta * delta;
    targetDepthMm = Math.max(targetDepthMm, -a);
    actualDepthMm = Math.max(actualDepthMm, -b);
    maxExcessMm = Math.max(maxExcessMm, delta);
    maxGougeMm = Math.max(maxGougeMm, -delta);
    if (delta > 0) excess += delta;
    else gouge -= delta;
  }
  function span(heights: Float32Array): [number, number] {
    let left = columns, right = -1, bottom = rows, top = -1;
    for (let i = 0; i < heights.length; i++) {
      if (heights[i] >= 0 || -heights[i] < targetDepthMm / 2) continue;
      const x = i % columns, y = Math.floor(i / columns);
      left = Math.min(left, x); right = Math.max(right, x);
      bottom = Math.min(bottom, y); top = Math.max(top, y);
    }
    return right < 0 ? [0, 0] : [(right - left + 1) * cellSizeMm, (top - bottom + 1) * cellSizeMm];
  }
  return {
    deviatingCells, targetSpanMm: span(target), actualSpanMm: span(actual),
    targetMm: target.slice(), deltaMm, comparedCells, rmsMm: comparedCells ? Math.sqrt(squared / comparedCells) : 0,
    maxExcessMm, maxGougeMm, targetDepthMm, actualDepthMm,
    excessVolumeMm3: excess * cellSizeMm ** 2, gougeVolumeMm3: gouge * cellSizeMm ** 2,
    peakPointMm: [(peak % columns + .5) * cellSizeMm, (Math.floor(peak / columns) + .5) * cellSizeMm],
  };
}
