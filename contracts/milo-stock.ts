import { miloPointOnSegment, miloSegmentFractionAtTime, type MiloMotionPlan, type MiloSegment, type MiloVec3 } from "./milo-motion";
import { arcCardinals, fullTurn } from "./milo-arc";

export const MILO_TOOL_DIAMETER_MM = 6;
export interface StockGeometry {
  widthMm: number; heightMm: number; thicknessMm: number; toolDiameterMm: number;
  cellSizeMm: number; columns: number; rows: number;
}

export function stockGeometry(widthMm: number = 75, heightMm: number = 60, thicknessMm: number = 10,
  toolDiameterMm: number = MILO_TOOL_DIAMETER_MM): StockGeometry {
  const cellSizeMm = 0.5;
  if ([widthMm, heightMm].some(n => !Number.isFinite(n) || n <= 0 || n > 150 || !Number.isInteger(n / cellSizeMm))) {
    throw new Error("毛坯宽高须为 0.5 mm 的正整数倍，且均不能超过 150 mm。");
  }
  if (!Number.isFinite(thicknessMm) || thicknessMm < 1 || thicknessMm > 50) throw new Error("毛坯厚度须在 1–50 mm 之间。");
  if (!Number.isFinite(toolDiameterMm) || toolDiameterMm < 1 || toolDiameterMm > 20) throw new Error("刀径须在 1–20 mm 之间。");
  return { widthMm, heightMm, thicknessMm, toolDiameterMm, cellSizeMm, columns: widthMm / cellSizeMm, rows: heightMm / cellSizeMm };
}

export const MILO_STOCK = Object.freeze(stockGeometry());
const edgeToleranceMm = 1e-10;

export interface MiloStockState {
  timeS: number;
  geometry?: StockGeometry;
  /** 行主序，格心工件坐标为 ((列+0.5)Δ, (行+0.5)Δ)。此顶面 Z 缓冲在下一次 seek 时复用。 */
  heights: Float32Array;
  columns: number; rows: number; cellSizeMm: number;
  removedVolumeMm3: number; maxDepthMm: number; revision: number;
}

interface Sweep {
  minX: number; maxX: number; minY: number; maxY: number;
  /** 刀盘接触此格心期间，使刀尖 Z 最低的段内比例。 */
  contact: (x: number, y: number) => number | undefined;
}

type CutSegment = Pick<MiloSegment, "startMm" | "endMm" | "arc">;

function lineSweep(s: CutSegment, end: MiloVec3, until: number, radius: number): Sweep {
  const [x0, y0, z0] = s.startMm, [x1, y1, z1] = s.endMm;
  const dx = x1 - x0, dy = y1 - y0, length = Math.hypot(dx, dy);
  const nx = length ? dx / length : 0, ny = length ? dy / length : 0;
  const descending = z1 < z0;
  return {
    minX: Math.min(x0, end[0]), maxX: Math.max(x0, end[0]), minY: Math.min(y0, end[1]), maxY: Math.max(y0, end[1]),
    contact(x, y) {
      const px = x - x0, py = y - y0;
      if (!length) return Math.hypot(px, py) <= radius + edgeToleranceMm ? (descending ? until : 0) : undefined;
      const perpendicular = Math.abs(px * ny - py * nx);
      if (perpendicular > radius + edgeToleranceMm) return;
      const along = px * nx + py * ny;
      const half = Math.sqrt(Math.max(0, (radius - perpendicular) * (radius + perpendicular)));
      const first = Math.max(0, along - half), last = Math.min(length * until, along + half);
      if (first <= last + edgeToleranceMm) return Math.max(0, Math.min(until, (descending ? last : first) / length));
    },
  };
}

function arcSweep(s: CutSegment, end: MiloVec3, until: number, radius: number): Sweep {
  const arc = s.arc!;
  const { radiusMm: r, startAngleRad: start, sweepRad } = arc;
  const sign = Math.sign(sweepRad), angle = Math.abs(sweepRad), span = angle * until;
  const descending = s.endMm[2] < s.startMm[2];
  const tolerance = edgeToleranceMm / r + 16 * Number.EPSILON * angle;
  const ux = Math.cos(start), uy = Math.sin(start), limit = radius + edgeToleranceMm;
  const outer = (2 * r + limit) * limit, inner = r > limit ? (limit - 2 * r) * limit : -Infinity;
  const deepest = descending ? end : s.startMm;
  let minX = Math.min(s.startMm[0], end[0]), maxX = Math.max(s.startMm[0], end[0]);
  let minY = Math.min(s.startMm[1], end[1]), maxY = Math.max(s.startMm[1], end[1]);
  for (const p of arcCardinals(arc)) {
    if (p.fraction > until) continue;
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return {
    minX, maxX, minY, maxY,
    contact(x, y) {
      const ex = x - deepest[0], ey = y - deepest[1];
      if (ex * ex + ey * ey <= limit * limit) return descending ? until : 0;
      const dx = x - s.startMm[0], dy = y - s.startMm[1], along = dx * ux + dy * uy;
      // |P-C|²-r² 在起点局部坐标展开。大半径短弧也能分辨刀盘切线两侧的格心。
      const difference = 2 * r * along + dx * dx + dy * dy;
      if (difference < inner || difference > outer) return;
      const across = dy * ux - dx * uy, radial = Math.hypot(r + along, across);
      if (!radial || radial + r <= radius) return descending ? until : 0;
      const separation = Math.abs(difference / (radial + r));
      const sine = Math.sqrt(Math.max(0, (radius - separation) * (radius + separation) / r / radial)) / 2;
      const half = 2 * Math.asin(Math.min(1, sine));
      const center = sign * Math.atan2(across, r + along);
      const lower = center - half, upper = center + half;
      // 角窗可能跨过零度。下降选最后一次接触，上升选首次接触。
      const period = descending ? Math.floor((span - lower + tolerance) / fullTurn) : Math.ceil((-upper - tolerance) / fullTurn);
      const first = Math.max(0, lower + period * fullTurn), last = Math.min(span, upper + period * fullTurn);
      if (first <= last + tolerance) return Math.max(0, Math.min(until, (descending ? last : first) / angle));
    },
  };
}

function blankStock(geometry: StockGeometry) {
  const { widthMm, heightMm, thicknessMm, toolDiameterMm } = geometry;
  const grid = stockGeometry(widthMm, heightMm, thicknessMm, toolDiameterMm);
  if (geometry.columns !== grid.columns || geometry.rows !== grid.rows || geometry.cellSizeMm !== grid.cellSizeMm) {
    throw new Error("毛坯尺寸与去料网格不一致。");
  }
  return { geometry: grid, heights: new Float32Array(grid.columns * grid.rows), removedVolumeMm3: 0, maxDepthMm: 0 };
}

type StockSurface = ReturnType<typeof blankStock>;

function cut(stock: StockSurface, s: CutSegment, until: number, end: MiloVec3): number {
  if (until <= 0) return 0;
  const { heights, geometry: { columns, rows, cellSizeMm, thicknessMm, toolDiameterMm } } = stock;
  const z0 = s.startMm[2], dz = s.endMm[2] - z0;
  const lowest = Math.fround(Math.max(-thicknessMm, Math.min(z0, end[2])));
  if (lowest >= 0) return 0;
  const radius = toolDiameterMm / 2;
  const sweep = s.arc ? arcSweep(s, end, until, radius) : lineSweep(s, end, until, radius);
  const firstCell = (coordinate: number) => Math.max(0, Math.ceil((coordinate - radius - edgeToleranceMm) / cellSizeMm - 0.5));
  const lastCell = (coordinate: number, count: number) => Math.min(count - 1, Math.floor((coordinate + radius + edgeToleranceMm) / cellSizeMm - 0.5));
  const left = firstCell(sweep.minX), right = lastCell(sweep.maxX, columns);
  const bottom = firstCell(sweep.minY), top = lastCell(sweep.maxY, rows);
  let removedHeight = 0;
  for (let row = bottom; row <= top; row++) {
    const y = (row + 0.5) * cellSizeMm;
    for (let col = left; col <= right; col++) {
      const i = row * columns + col;
      if (heights[i] <= lowest) continue;
      const u = sweep.contact((col + 0.5) * cellSizeMm, y);
      if (u === undefined) continue;
      const z = Math.fround(Math.max(-thicknessMm, z0 + dz * u));
      if (z >= heights[i]) continue;
      removedHeight += heights[i] - z;
      heights[i] = z;
      stock.maxDepthMm = Math.max(stock.maxDepthMm, -z);
    }
  }
  const removed = removedHeight * cellSizeMm ** 2;
  stock.removedVolumeMm3 += removed;
  return removed;
}

/** 按反馈段原地更新格高，仅返回本段新去除的体积（mm³）。 */
export function createFeedbackCutter(geometry: StockGeometry) {
  const stock = blankStock(geometry);
  return {
    heights: stock.heights,
    sweep: (startMm: MiloVec3, endMm: MiloVec3) => cut(stock, { startMm, endMm }, 1, endMm),
  };
}

/** 已完成段存入底图，当前段从底图绘制，任意正反向 seek 使用同一几何定义。 */
function stockPlayback(geometry: StockGeometry, count: number, durationS: number, endTime: (index: number) => number,
  sweep: (stock: StockSurface, index: number, timeS?: number) => void) {
  const committed = blankStock(geometry), heights = new Float32Array(committed.heights.length);
  const { columns, rows, cellSizeMm } = committed.geometry;
  const stride = Math.max(1, Math.ceil(count / 16)), checkpoints = new Map<number, StockSurface>();
  let prefix = 0, revision = 0, lastFrame: MiloStockState | undefined;

  function seek(timeS: number): MiloStockState {
    if (!Number.isFinite(timeS)) throw new Error("去料回放时间必须为有限秒数。");
    const t = Math.max(0, Math.min(durationS, timeS));
    if (lastFrame?.timeS === t) return lastFrame;
    let lo = 0, hi = count;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (endTime(mid) <= t) lo = mid + 1;
      else hi = mid;
    }
    const completed = lo, boundary = Math.floor(completed / stride) * stride;
    if (prefix > completed || (boundary > prefix && checkpoints.has(boundary))) {
      const saved = checkpoints.get(boundary);
      if (saved) committed.heights.set(saved.heights); else committed.heights.fill(0);
      committed.removedVolumeMm3 = saved?.removedVolumeMm3 ?? 0;
      committed.maxDepthMm = saved?.maxDepthMm ?? 0;
      prefix = saved ? boundary : 0;
    }
    while (prefix < completed) {
      sweep(committed, prefix++);
      if (prefix % stride === 0 && !checkpoints.has(prefix)) checkpoints.set(prefix, { ...committed, heights: committed.heights.slice() });
    }
    heights.set(committed.heights);
    const frame = { ...committed, timeS: t, heights, columns, rows, cellSizeMm, revision: ++revision };
    if (completed < count) sweep(frame, completed, t);
    lastFrame = frame;
    return frame;
  }
  return { seek };
}

export function createMiloStockPlayback(plan: MiloMotionPlan) {
  return stockPlayback(MILO_STOCK, plan.segments.length, plan.durationS, i => plan.segments[i].endS, (stock, i, t) => {
    const segment = plan.segments[i];
    if (segment.mode === "G0") return;
    const fraction = t === undefined ? 1 : miloSegmentFractionAtTime(segment, t);
    cut(stock, segment, fraction, miloPointOnSegment(segment, fraction));
  });
}

/** 反馈轨迹直接给出刀尖工件坐标。任一段接触毛坯即扫掠，包括快移和末端保持。 */
export function createFeedbackStockPlayback(samples: readonly { timeS: number; actualMm: MiloVec3 }[], geometry: StockGeometry = MILO_STOCK) {
  const count = Math.max(0, samples.length - 1);
  return stockPlayback(geometry, count, samples.at(-1)?.timeS ?? 0, i => samples[i + 1].timeS, (stock, i, t) => {
    const a = samples[i], b = samples[i + 1];
    const fraction = t === undefined ? 1 : Math.max(0, Math.min(1, (t - a.timeS) / (b.timeS - a.timeS)));
    const end: MiloVec3 = fraction === 1 ? b.actualMm : [
      a.actualMm[0] + (b.actualMm[0] - a.actualMm[0]) * fraction,
      a.actualMm[1] + (b.actualMm[1] - a.actualMm[1]) * fraction,
      a.actualMm[2] + (b.actualMm[2] - a.actualMm[2]) * fraction,
    ];
    cut(stock, { startMm: a.actualMm, endMm: b.actualMm }, fraction, end);
  });
}
