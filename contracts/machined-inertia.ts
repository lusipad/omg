import { measureMachinedPart, type MachinedRecord } from "./machining-spec";

/** 板件包络中心为局部原点。张量以余料质心为基准，按 MJCF 的 xx yy zz xy xz yz 排列。 */
export function machinedInertia(cut: MachinedRecord): {
  massKg: number;
  centerMm: [number, number, number];
  inertiaKgM2: [number, number, number, number, number, number];
} {
  const { massKg, geometry: { columns, rows, thicknessMm, cellSizeMm: cell } } = measureMachinedPart(cut);
  // 同种材料且格底面积相等，柱高就是相对质量。每个长方柱包含自身的二阶矩。
  const cellVariance = cell * cell / 12;
  let weight = 0, sx = 0, sy = 0, sz = 0;
  let xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0;
  for (let i = 0; i < cut.heightsMm.length; i++) {
    const h = thicknessMm + cut.heightsMm[i];
    const x = (i % columns + 0.5 - columns / 2) * cell;
    const y = (Math.floor(i / columns) + 0.5 - rows / 2) * cell;
    const z = cut.heightsMm[i] / 2;
    weight += h;
    sx += h * x; sy += h * y; sz += h * z;
    xx += h * (x * x + cellVariance);
    yy += h * (y * y + cellVariance);
    zz += h * (z * z + h * h / 12);
    xy += h * x * y; xz += h * x * z; yz += h * y * z;
  }
  const cx = sx / weight, cy = sy / weight, cz = sz / weight;
  xx -= sx * cx; yy -= sy * cy; zz -= sz * cz;
  const scale = massKg / weight * 1e-6;
  return {
    massKg,
    centerMm: [cx, cy, cz],
    inertiaKgM2: [
      (yy + zz) * scale, (xx + zz) * scale, (xx + yy) * scale,
      (sx * cy - xy) * scale, (sx * cz - xz) * scale, (sy * cz - yz) * scale,
    ],
  };
}
