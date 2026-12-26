import { createLocalLeaf } from "./device-composition-edit";
import { cncComponents, resolveCncHardware } from "./cnc-hardware";
import { parseFactoryLayout, upsertFactoryLayout, type FactoryLayout } from "./factory";
import { CUTTING_TOOLS, STOCK_BLANKS, machiningSpec, type MachiningSettings } from "./machining-spec";
import { packageKey } from "./twin-device";
import { installPackage, type TwinWorkspace } from "./twin-simulation";

const rating = (label: string, value: number, unit: string) => ({ label, value, unit });
const processParts = [
  ...CUTTING_TOOLS.map(t => createLocalLeaf({ ...t, shape: "shaft", note: "可复用刀具。按实心两段圆柱估算质量和惯量。", ratings: {
    diameterMm: rating("刃径", t.diameterMm, "mm"), fluteMm: rating("有效刃长", t.fluteMm, "mm"),
    shankMm: rating("柄径", t.shankMm, "mm"), teeth: rating("刃数", t.teeth, "1"),
    massKg: rating("刀具质量", t.massKg, "kg"), inertiaKgM2: rating("转动惯量", t.inertiaKgM2, "kg.m2"),
  } })),
  ...STOCK_BLANKS.map(s => createLocalLeaf({ ...s, shape: "plate", note: "单件加工用料。密度和切削比能为教学假设。", ratings: {
    widthMm: rating("X 长度", s.widthMm, "mm"), heightMm: rating("Y 夹持宽度", s.heightMm, "mm"),
    thicknessMm: rating("厚度", s.thicknessMm, "mm"), massKg: rating("毛坯质量", s.massKg, "kg"),
    densityKgMm3: rating("密度", s.material.densityKgMm3, "kg/mm³"), energyJMm3: rating("切削比能", s.material.energyJMm3, "J/mm³"),
  } })),
];

export function machiningParts(settings: MachiningSettings) {
  return [
    { id: "tool", label: "周转刀具", quantity: 1, packageKey: settings.toolKey },
    { id: "stock", label: "单件耗用毛坯", quantity: 1, packageKey: settings.stockKey },
  ];
}

export function resolveMachining(workspace: TwinWorkspace, settings: MachiningSettings) {
  const spec = machiningSpec(settings);
  for (const [name, key] of [["刀具", settings.toolKey], ["毛坯", settings.stockKey]]) {
    const item = workspace.packages.find(p => packageKey(p) === key);
    if (!item) throw new Error(`本次加工缺少${name}修订，请重新装夹。`);
    const catalog = processParts.find(p => packageKey(p) === key)!;
    if (JSON.stringify(item) !== JSON.stringify(catalog)) throw new Error(`${name}资料与所选修订不一致，请核对工艺库。`);
  }
  return spec;
}

/** 工序随实例保存，换刀或卸料均不改变机床本体的组成。 */
export function configureMachining(workspace: TwinWorkspace, layout: FactoryLayout, resourceId: string, settings?: MachiningSettings) {
  const resource = layout.resources.find(r => r.id === resourceId);
  if (!resource) throw new Error("找不到待装夹的机床。");
  if (settings) {
    const { tool, stock } = machiningSpec(settings);
    const machine = workspace.packages.find(p => packageKey(p) === resource.packageKey);
    if (!machine?.contour) throw new Error("请先装好三轴机床。");
    resolveCncHardware(workspace, cncComponents(workspace, machine), stock.heightMm);
    for (const { key } of [tool, stock]) workspace = installPackage(workspace, processParts.find(p => packageKey(p) === key));
  }
  const next = { ...resource };
  if (settings) next.machining = settings;
  else delete next.machining;
  const updated = parseFactoryLayout({ ...layout, resources: layout.resources.map(r => r === resource ? next : r) });
  return { workspace: upsertFactoryLayout(workspace, updated), layout: updated };
}
