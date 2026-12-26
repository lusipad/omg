import { z } from "zod";
import { signalIdSchema } from "./mechanical-types";
import { MILO_MAX_PROGRAM_CHARS } from "./milo-motion";
import { stockGeometry } from "./milo-stock";
import { isPackageKey, packageKey } from "./package-identity";

// 教学件目录。刀刃按实心圆柱近似，柄径 8 mm，总长 36 mm，伸出夹头 16 mm。
function identity(model: string) {
  const fields = { manufacturer: "构元工艺库", model, revision: "1" };
  return { ...fields, key: packageKey(fields) };
}

export const CUTTING_TOOLS = [6, 4, 8].map(diameterMm => {
  const fluteMm = 6.5, shankMm = 8;
  const cylinderKg = (d: number, lengthMm: number) => Math.PI * (d / 2) ** 2 * lengthMm * 14.5e-6;
  const cutting = cylinderKg(diameterMm, fluteMm), shank = cylinderKg(shankMm, 36 - fluteMm);
  return { ...identity(`双刃平底铣刀 · Ø${diameterMm} mm`), diameterMm, fluteMm, shankMm, teeth: 2,
    massKg: shank + cutting, inertiaKgM2: (shank * shankMm ** 2 + cutting * diameterMm ** 2) / 8e6 };
});

// 切削比能和密度为可复算的材料假设，非现场标定值。
export const MATERIALS = [
  { name: "铝合金", densityKgMm3: 2.7e-6, energyJMm3: 0.4 },
  { name: "聚甲醛", densityKgMm3: 1.41e-6, energyJMm3: 0.18 },
  { name: "钢", densityKgMm3: 7.85e-6, energyJMm3: 2 },
];
export const STOCK_BLANKS = MATERIALS.flatMap(material =>
  [[75, 60, 10], [80, 55, 8], [75, 60, 6], [90, 64, 12]].map(([widthMm, heightMm, thicknessMm]) => {
    const size = `${widthMm} × ${heightMm} × ${thicknessMm} mm`;
    const volumeMm3 = widthMm * heightMm * thicknessMm;
    return { ...identity(`${material.name}板坯 · ${size}`), material, size, widthMm, heightMm, thicknessMm,
      volumeMm3, massKg: volumeMm3 * material.densityKgMm3 };
  }));

const revisionKey = z.string().max(4096).refine(isPackageKey, "请指定完整设备修订。");
export const machiningSchema = z.strictObject({
  toolKey: revisionKey, stockKey: revisionKey, rpm: z.number().finite().positive("主轴转速必须为正数。"),
});
export type MachiningSettings = z.infer<typeof machiningSchema>;
export const DEFAULT_CUT: MachiningSettings = { toolKey: CUTTING_TOOLS[0].key, stockKey: STOCK_BLANKS[0].key, rpm: 3000 };

export function machiningSpec({ toolKey, stockKey, rpm }: MachiningSettings) {
  const tool = CUTTING_TOOLS.find(t => t.key === toolKey);
  const stock = STOCK_BLANKS.find(s => s.key === stockKey);
  if (!tool) throw new Error("请选择工艺库中的平底刀具修订。");
  if (!stock) throw new Error("请选择工艺库中的板材毛坯修订。");
  if (!Number.isFinite(rpm) || rpm <= 0) throw new Error("主轴转速必须为有限正数。");
  return { tool, stock, rpm, geometry: stockGeometry(stock.widthMm, stock.heightMm, stock.thicknessMm, tool.diameterMm) };
}

export const machinedRecordSchema = machiningSchema.extend({
  machineKey: revisionKey, layoutId: signalIdSchema, resourceId: signalIdSchema,
  program: z.string().min(1).max(MILO_MAX_PROGRAM_CHARS),
  heightsMm: z.array(z.number().finite().nonpositive()).max(90000),
  feed: z.strictObject({
    model: z.literal("GouyuanCutFeed.TrackingAxis@1.0.0"),
    targetHeightsMm: z.array(z.number().finite().nonpositive()).max(90000),
  }).optional(),
});
export type MachinedRecord = z.infer<typeof machinedRecordSchema>;

/** 加工履历只作为来源，不把机床、刀具或原材料递归算入成品 BOM。 */
export function measureMachinedPart(cut: MachinedRecord) {
  const spec = machiningSpec(cut);
  const { geometry, stock, tool } = spec;
  if (cut.heightsMm.length !== geometry.columns * geometry.rows) throw new Error("加工件高度网格与毛坯尺寸不符。");
  if (cut.feed && (cut.feed.targetHeightsMm.length !== cut.heightsMm.length ||
      cut.feed.targetHeightsMm.some(z => z < -geometry.thicknessMm))) throw new Error("加工件指令高度网格与毛坯不符。");
  let removed = 0, maxDepthMm = 0;
  for (const z of cut.heightsMm) {
    if (!Number.isFinite(z) || z > 0 || z <= -geometry.thicknessMm || z < -tool.fluteMm) throw new Error("加工件切深超出毛坯或刀具有效刃长。");
    removed -= z;
    maxDepthMm = Math.max(maxDepthMm, -z);
  }
  const removedVolumeMm3 = removed * geometry.cellSizeMm ** 2;
  if (!removedVolumeMm3) throw new Error("当前工序没有去料，不能保存加工件。");
  const massKg = (stock.volumeMm3 - removedVolumeMm3) * stock.material.densityKgMm3;
  return { ...spec, removedVolumeMm3, maxDepthMm, massKg };
}
