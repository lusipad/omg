import { BufferAttribute, Triangle } from "three";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import { machinedStockState } from "@contracts/machined-part";
import type { MiloStockState } from "@contracts/milo-stock";
import type { DevicePackage } from "@contracts/twin-device";
import { createMiloStockMesh } from "@/components/milo-stock-geometry";

// 两根高柱只接触同一条竖棱时会有四面共边。只在其中一根的角点留出微小间隙。
const gapMm = 0.0005;
function separateCorners(frame: MiloStockState) {
  const { heights: z, columns, rows } = frame;
  const corners: [number, number][] = [];
  for (let i = columns + 1; i < z.length; i++) {
    if (i % columns === 0) continue;
    const a = z[i - columns - 1], b = z[i - columns], c = z[i - 1], d = z[i];
    const edge = (Math.floor(i / columns) * 3 - 1) * columns * 3 + (i % columns) * 3;
    if (Math.min(a, d) > Math.max(b, c)) corners.push([edge - 1, Math.max(b, c)]);
    if (Math.min(b, c) > Math.max(a, d)) corners.push([edge, Math.max(a, d)]);
  }
  if (!corners.length) return frame;
  // 每格分成三行三列以隔离四个角。建面后按原格边和间隙宽度恢复 XY 坐标。
  const size = { columns: columns * 3, rows: rows * 3, cellSizeMm: frame.cellSizeMm / 3 };
  const heights = new Float32Array(size.columns * size.rows);
  for (let j = 0; j < size.rows; j++) {
    const offset = j * size.columns, src = Math.floor(j / 3) * columns;
    for (let k = 0; k < size.columns; k++) heights[offset + k] = z[src + Math.floor(k / 3)];
  }
  for (const [i, h] of corners) heights[i] = h;
  return { ...frame, ...size, heights, geometry: { ...frame.geometry!, ...size } };
}

/** 以毛坯左下角底面为原点。所有处理仅作用于 STL 副本，原始格高参与装配和核重。 */
export function machinedStl(part: DevicePackage): Uint8Array<ArrayBuffer> {
  const frame = machinedStockState(part);
  const { heights } = frame;
  const { thicknessMm } = frame.geometry!;
  // 先在 STL 的单精度坐标系合并同高层，以免平移后产生零面积壁面。
  for (let i = 0; i < heights.length; i++) heights[i] = Math.fround(thicknessMm + heights[i]) - thicknessMm;
  if (heights.some(z => z <= -thicknessMm) || !heights.some(z => z < 0)) {
    throw new Error("STL 浮点精度不足以保留切削几何。");
  }
  const surface = separateCorners(frame);
  const stock = createMiloStockMesh(surface.geometry);
  try {
    stock.update(surface);
    const { geometry } = stock.mesh;
    geometry.translate(0, 0, thicknessMm);
    // STLExporter 读取完整索引。只保留当前绘制范围内、平移到 STL 浮点坐标后仍有面积的面。
    const { start, count } = geometry.drawRange;
    const indices = geometry.getIndex()!.array, position = geometry.getAttribute("position");
    if (surface !== frame) {
      const coordinate = (value: number) => {
        const line = Math.round(value / surface.cellSizeMm);
        return Math.round(line / 3) * frame.cellSizeMm + [0, gapMm, -gapMm][line % 3];
      };
      for (let i = 0; i < position.count; i++) position.setXY(i, coordinate(position.getX(i)), coordinate(position.getY(i)));
    }
    const triangle = new Triangle();
    let n = 0;
    for (let i = start; i < start + count; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      if (!triangle.setFromAttributeAndIndices(position, a, b, c).getArea()) continue;
      indices[n++] = a; indices[n++] = b; indices[n++] = c;
    }
    geometry.setIndex(new BufferAttribute(indices.subarray(0, n), 1));
    const bytes = new Uint8Array(new STLExporter().parse(stock.mesh, { binary: true }).buffer);
    const header = "Gouyuan CNC | mm | lower-left base origin" + (surface !== frame ? ` | XY corner relief ${gapMm} mm` : "");
    new TextEncoder().encodeInto(header, bytes.subarray(0, 80));
    return bytes;
  } finally {
    stock.dispose();
  }
}
