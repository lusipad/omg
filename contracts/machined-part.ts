import { measureMachinedPart, type MachinedRecord } from "./machining-spec";
import { resolveMachining } from "./machining";
import type { MiloStockState } from "./milo-stock";
import { pickUniqueRevision } from "./sandbox-challenges";
import { buildPrimitivePartPackage, packageKey, parseDevicePackage, type DevicePackage } from "./twin-device";
import { installPackage, type TwinWorkspace } from "./twin-simulation";

export function createMachinedPart(workspace: TwinWorkspace, name: string, cut: MachinedRecord) {
  const model = name.trim();
  if (!model || model.length > 160) throw new Error("成品型号需填写 1–160 个字符。");
  const layout = workspace.factories?.find(f => f.id === cut.layoutId);
  const resource = layout?.resources.find(r => r.id === cut.resourceId);
  if (resource?.packageKey !== cut.machineKey) throw new Error("机床修订已改变，请重新加工。");
  const active = resource.machining;
  if (!active || active.toolKey !== cut.toolKey || active.stockKey !== cut.stockKey || active.rpm !== cut.rpm ||
      (resource.contourRun && resource.contourRun.program !== cut.program)) {
    throw new Error("当前工序或加工程序已改变，请重新加工后保存成品。");
  }
  resolveMachining(workspace, active);
  const { stock, tool, massKg, removedVolumeMm3, maxDepthMm } = measureMachinedPart(cut);
  const plate = buildPrimitivePartPackage({
    manufacturer: "构元加工件", model, revision: "P1",
    title: "CNC 铣削成品", locator: `${cut.layoutId} / ${cut.resourceId}`,
    excerpt: `${stock.model} · ${tool.model} · ${cut.rpm} rpm。按刀尖反馈高度网格计算几何和净质量。`,
    primitive: { shape: "plate", widthMm: stock.widthMm, depthMm: stock.heightMm, thicknessMm: stock.thicknessMm, finish: "workpiece_alloy" },
    input: { positionMm: [0, 0, -stock.thicknessMm / 2], quatWxyz: [1, 0, 0, 0] },
  });
  const part = pickUniqueRevision(workspace.packages, parseDevicePackage({
    ...plate, machined: cut, composition: { kind: "leaf", shape: "plate", note: plate.source.excerpt },
    parameters: {
      massKg: { label: "加工后净质量", status: "derived", unit: "kg", value: massKg },
      removedVolumeMm3: { label: "去料体积", status: "derived", unit: "mm³", value: removedVolumeMm3 },
      maxDepthMm: { label: "最大切深", status: "derived", unit: "mm", value: maxDepthMm },
    },
  }));
  return { workspace: installPackage(workspace, part), partKey: packageKey(part) };
}

export function machinedStockState(device: DevicePackage): MiloStockState {
  if (!device.machined) throw new Error("请选择已入库的加工件。");
  const { geometry, removedVolumeMm3, maxDepthMm } = measureMachinedPart(device.machined);
  const { columns, rows, cellSizeMm } = geometry;
  return { geometry, columns, rows, cellSizeMm, removedVolumeMm3, maxDepthMm,
    heights: Float32Array.from(device.machined.heightsMm), timeS: 0, revision: 1 };
}
