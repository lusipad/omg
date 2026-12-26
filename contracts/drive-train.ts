import machineDefinition from "../public/assemblies/cnc-factory/contour-template.device.json";
import stock from "../public/assemblies/cnc-factory/project.twin.json";
import screw5 from "../public/assemblies/feed-axis/screw-5.device.json";
import screw10 from "../public/assemblies/feed-axis/screw-10.device.json";
import table5 from "../public/assemblies/feed-axis/table-5.device.json";
import table20 from "../public/assemblies/feed-axis/table-20.device.json";
import { CONTOUR_AXES, inspectCncAssembly } from "./cnc-contour";
import { CNC_SLOTS, resolveCncHardware, type CncComponents } from "./cnc-hardware";
import { deviceCompositionClosure, getDeviceParts } from "./device-composition";
import { parseFactoryLayout, upsertFactoryLayout } from "./factory";
import { applyFactoryStructureRevision } from "./factory-structure";
import { componentNames, resolveGuide, resolveScrew, workshopKind } from "./machine-parts";
import { isBuiltMotor } from "./drive-motor";
import { DRIVE_MOTOR_FIT, feedAxisSource, feedDriveSettings, hasAxisFasteners, inspectMotorAxisPort, payloadMassKg, resolveMountedAxis, resolveServoMotor } from "./motor-assembly";
import { resolveSpindle } from "./spindle-run";
import { pickUniqueRevision } from "./sandbox-challenges";
import { packageKey, parseDevicePackage, type DevicePackage, type MotorAxisPort } from "./twin-device";
import { installDeviceDependencies, installPackage, type TwinWorkspace } from "./twin-simulation";

const kit = stock.packages.map(parseDevicePackage);
const template = parseDevicePackage(machineDefinition);
const frameParts = getDeviceParts(template).filter(p => p.id !== "feed");
const axisParts = getDeviceParts(kit.find(p => p.model === "FEED-AXIS-600")!)
  .filter(p => !["motor", "screw", "table"].includes(p.id));
const manufacturer = "构元自造";
export type AxisChoices = Record<typeof CONTOUR_AXES[number], string>;
export type AxisComponents = { screw?: string; guide?: string; driver?: string; payload?: string; baseKey?: string };

export function axisComponents(workspace: TwinWorkspace, device: DevicePackage): AxisComponents {
  const parts = getDeviceParts(device);
  const screw = parts.find(p => p.id === "screw")?.packageKey;
  return {
    baseKey: packageKey(device),
    screw: workshopKind(workspace.packages.find(p => packageKey(p) === screw)) === "screw" ? screw : undefined,
    guide: parts.find(p => p.id === "guide")?.packageKey,
    driver: parts.find(p => p.id === "driver")?.packageKey,
    payload: parts.find(p => p.id === "payload")?.packageKey,
  };
}

export function isFeedAxis(device: DevicePackage) {
  return device.axisPorts?.length === 1 && device.axisPorts[0].id === "feed" && !device.axisPorts[0].path.length;
}

function slotDevice(ws: TwinWorkspace, parent: DevicePackage, id: string) {
  const key = getDeviceParts(parent).find(p => p.id === id)?.packageKey;
  return ws.packages.find(p => packageKey(p) === key);
}

export function isBuiltAxis(ws: TwinWorkspace, axis: DevicePackage | undefined) {
  return !!axis && isFeedAxis(axis) && hasAxisFasteners(axis) && isBuiltMotor(slotDevice(ws, axis, "motor")) &&
    ["screw", "guide", "driver"].every(id => workshopKind(slotDevice(ws, axis, id)) === id);
}

function missingBuiltParts(ws: TwinWorkspace, choices: AxisChoices, components: CncComponents) {
  const missing: string[] = [];
  for (const id of CONTOUR_AXES) {
    if (!isBuiltAxis(ws, ws.packages.find(p => packageKey(p) === choices[id]))) missing.push(`${id.toUpperCase()} 轴`);
  }
  for (const id of CNC_SLOTS) {
    const pkg = ws.packages.find(p => packageKey(p) === components[id]);
    if (!pkg || workshopKind(pkg) !== id) missing.push(componentNames[id]);
    else if (id === "spindle" && !isBuiltMotor(slotDevice(ws, pkg, "motor"))) missing.push("自造主轴电机");
  }
  return missing;
}

export function requireBuiltCnc(ws: TwinWorkspace, choices: AxisChoices, components: CncComponents) {
  const missing = missingBuiltParts(ws, choices, components);
  if (missing.length) throw new Error(`未装齐自制件：${missing.join("、")}。`);
}

export function resolveFeedAxis(workspace: TwinWorkspace, axisKey: string, targetMm: number) {
  const root = workspace.packages.find(p => packageKey(p) === axisKey);
  if (!root || !isFeedAxis(root)) throw new Error("请选择已保存的直线轴修订。");
  const resource = { id: "feed", name: root.model, packageKey: axisKey, positionM: [0, 0] as [number, number] };
  const mount = inspectMotorAxisPort(workspace, resource, root, root.axisPorts![0]);
  const result = resolveMountedAxis(workspace, mount, targetMm);
  const { missing } = deviceCompositionClosure(workspace.packages, [axisKey]);
  if (missing.length) throw new Error(`直线轴缺少部件修订 ${missing.join("、")}`);
  return result;
}

/** 未给出整件导程时只计已装件，不为从零装配的空位补入教学丝杠、导轨。 */
export function feedAxisParts(project: TwinWorkspace, motorKey: string, tableMassKg: number, components: AxisComponents, leadMmPerRev?: number) {
  const screw = [screw5, screw10].find(p => p.feed.leadMmPerRev === leadMmPerRev);
  const table = [table5, table20].find(p => p.feed.massKg === tableMassKg);
  if ((!components.screw && leadMmPerRev !== undefined && !screw) || !table) throw new Error("请选择有设备定义的丝杠和工作台。");
  const previous = components.baseKey ? resolveFeedAxis(project, components.baseKey, 0).axis : undefined;
  const hardware = previous ? getDeviceParts(previous).filter(p => !["motor", "screw", "table", "guide", "driver", "payload"].includes(p.id)) : [...axisParts];
  const railSlot = (p: { id: string }) => p.id === "rails" || p.id === "shoes";
  const standardRails = !components.guide && leadMmPerRev !== undefined;
  const restoreRails = previous && standardRails && getDeviceParts(previous).some(p => p.id === "guide");
  if (restoreRails) hardware.push(...axisParts.filter(railSlot));
  const retained = standardRails ? hardware : hardware.filter(p => !railSlot(p));
  const required = previous ? restoreRails ? axisParts.filter(railSlot) : [] : retained;
  let workspace = installDeviceDependencies(project, kit, required.map(p => p.packageKey));
  const purchased = (part: typeof screw | typeof table) => {
    const pkg = parseDevicePackage({ ...part, revision: "1-BOM", composition: { kind: "leaf", note: "按整件计量。" } });
    workspace = installPackage(workspace, pkg);
    return packageKey(pkg);
  };
  const screwKey = components.screw ?? (screw && purchased(screw));
  const parts = [
    ...(motorKey ? [{ id: "motor", label: "进给电机", packageKey: motorKey, quantity: 1 }] : []),
    ...(screwKey ? [{ id: "screw", label: "丝杠", packageKey: screwKey, quantity: 1 }] : []),
    { id: "table", label: "工作台", packageKey: purchased(table), quantity: 1 },
    ...(components.guide ? [{ id: "guide", label: "导轨组", packageKey: components.guide, quantity: 1 }] : []),
    ...(components.driver ? [{ id: "driver", label: "进给驱动器", packageKey: components.driver, quantity: 1 }] : []),
    ...(components.payload ? [{ id: "payload", label: "随台加工件", packageKey: components.payload, quantity: 1 }] : []),
    ...retained,
  ];
  return { workspace, parts };
}

export function buildFeedAxis(project: TwinWorkspace, motorKey: string, leadMmPerRev: number, tableMassKg: number, components: AxisComponents = {}) {
  const { motor } = resolveServoMotor(project, motorKey);
  const fit = motor.motorPhysics!.fit;
  const base = template.axisPorts![0];
  if (fit !== DRIVE_MOTOR_FIT && fit !== base.fit) throw new Error("所选电机未声明适用的直驱丝杠接口。");
  const { workspace, parts } = feedAxisParts(project, motorKey, tableMassKg, components, leadMmPerRev);
  if (components.screw) leadMmPerRev = resolveScrew(project, components.screw).leadMmPerRev;
  const guide = components.guide ? resolveGuide(project, components.guide) : undefined;
  const payloadKg = components.payload ? payloadMassKg(project, components.payload) : 0;
  const atom = fit === DRIVE_MOTOR_FIT;
  const port: MotorAxisPort = {
    ...base, id: "feed", name: "直线轴", path: [], fit, leadMmPerRev, tableMassKg: tableMassKg + (guide?.movingMassKg ?? 0) + payloadKg,
    ...feedDriveSettings(project, motor, components.driver),
    ...(atom && { driveReferenceInertiaKgM2: 5e-6 }),
    source: feedAxisSource(leadMmPerRev, tableMassKg, guide, atom, !!components.driver, payloadKg),
  };
  const axis = pickUniqueRevision(workspace.packages, parseDevicePackage({
    schemaVersion: 1, manufacturer, model: "直驱丝杠轴", revision: "A1", ports: [], rules: [],
    source: { kind: "local", url: "", title: "直线轴装配", locator: "进给轴", excerpt: port.source },
    composition: { kind: "assembly", shape: "shaft", parts }, axisPorts: [port],
  }));
  const next = installPackage(workspace, axis);
  const axisKey = packageKey(axis);
  resolveFeedAxis(next, axisKey, 0);
  return { workspace: next, axisKey };
}

export function openDriveCnc(workspace: TwinWorkspace, layoutId: string) {
  const layout = workspace.factories?.find(f => f.id === layoutId);
  if (!layout) throw new Error("已存机床不存在，请重新选择。");
  const { axes, root, components, hardware, contour, movingMassKg, machining } = inspectCncAssembly(workspace, layout, "cnc");
  const [x, y, z] = axes.map(axis => packageKey(axis.axis));
  const choices = { x, y, z };
  const fromZero = missingBuiltParts(workspace, choices, components).length === 0;
  return { workspace, layout, cncKey: packageKey(root), choices, components, hardware, contour, movingMassKg, fromZero, machining, spindleKey: components.spindle };
}

function axisSlots(choices: AxisChoices) {
  return CONTOUR_AXES.filter(id => choices[id]).map(id => ({
    id, label: `${id.toUpperCase()} 轴`, quantity: 1, packageKey: choices[id],
  }));
}

export function draftCncParts(choices: AxisChoices, components: CncComponents) {
  const mounted = frameParts.flatMap(slot => {
    const key = components[slot.id as keyof CncComponents];
    return key ? [{ ...slot, packageKey: key }] : [];
  });
  return [...axisSlots(choices), ...mounted];
}

export function buildThreeAxisCnc(project: TwinWorkspace, choices: AxisChoices, program?: string,
  selection?: CncComponents | string, baseLayoutId?: string) {
  const previous = baseLayoutId ? openDriveCnc(project, baseLayoutId) : undefined;
  const source = previous && project.packages.find(p => packageKey(p) === previous.cncKey);
  // 兼容早期只指定主轴的调用。未编辑的安装位保留来源机床的实际修订和数量。
  const components = { ...previous?.components, ...(typeof selection === "string" ? { spindle: selection } : selection) };
  const hardware = resolveCncHardware(project, components, previous?.machining?.stock.heightMm);
  const axes = CONTOUR_AXES.map(id => resolveFeedAxis(project, choices[id], 0));
  const spindle = components.spindle ? resolveSpindle(project, components.spindle) : undefined;
  const axisPorts = axes.map(({ port }, i) => {
    const id = CONTOUR_AXES[i];
    const load = id === "y" ? hardware.fixture?.massKg : id === "z" ? spindle?.massKg : undefined;
    return { ...port, id, name: `${id.toUpperCase()} 轴`, path: [id], tableMassKg: port.tableMassKg + (load ?? 0),
      source: port.source + (load ? `${id === "y" ? "Y 轴另带夹具" : "Z 轴另带主轴总成"} ${load.toFixed(5)} kg。` : "") };
  });
  const parts = axisSlots(choices);
  const frame = source ? getDeviceParts(source).filter(p => !["x", "y", "z"].includes(p.id)) : [...frameParts];
  const required: string[] = [];
  for (const slot of CNC_SLOTS) {
    const index = frame.findIndex(p => p.id === slot);
    const standard = frameParts.find(p => p.id === slot)!;
    if (index < 0) throw new Error(`机床缺少${standard.label}安装位。`);
    const key = components[slot];
    if (key) frame[index] = { ...standard, packageKey: key };
    else if (!source || previous?.components[slot]) {
      frame[index] = standard;
      required.push(standard.packageKey);
    }
  }
  let workspace = installDeviceDependencies(project, kit, required);
  const cnc = pickUniqueRevision(workspace.packages, parseDevicePackage({
    // 保存基础机械包络，运行时按实装的导轨、床身与控制柜重新求交。
    ...(source ?? template), manufacturer, model: "三轴 CNC 机床", revision: "C1", axisPorts, contour: template.contour,
    composition: { shape: "box", ...source?.composition, kind: "assembly", parts: [...parts, ...frame] },
    source: source?.source ?? { ...template.source, title: "三轴 CNC 装配", locator: "X / Y / Z 独立进给轴" },
  }));
  workspace = installPackage(workspace, cnc);
  const cncKey = packageKey(cnc);
  const prior = previous && applyFactoryStructureRevision(project, previous.layout, "cnc", previous.cncKey, workspace, cncKey).layout;
  const resource = prior?.resources[0] ?? { id: "cnc", name: cnc.model, packageKey: cncKey, positionM: [0, 0] };
  let index = 1;
  while (workspace.factories?.some(f => f.id === `drive-cnc-${index}`)) index++;
  const candidate = parseFactoryLayout({
    schemaVersion: 1, kind: "factory-layout", id: `drive-cnc-${index}`, name: `三轴 CNC · ${cnc.revision}`,
    resources: [{ ...resource, ...(program !== undefined && { contourRun: { program } }) }],
    lines: prior?.lines ?? [{ id: "line", name: "单机试切", batch: { quantity: 1, releaseIntervalS: 0 },
      stages: [{ id: "cut", name: "铣削", operation: "machine", stations: ["cnc"], carriers: [] }] }],
  });
  const saved = workspace.factories?.find(f => f.id.startsWith("drive-cnc-") &&
    JSON.stringify(f.resources) === JSON.stringify(candidate.resources) && JSON.stringify(f.lines) === JSON.stringify(candidate.lines));
  const layout = saved ?? candidate;
  const { contour, movingMassKg, machining } = inspectCncAssembly(workspace, layout, "cnc");
  return { workspace: saved ? workspace : upsertFactoryLayout(workspace, layout), cncKey, layout, choices,
    components, hardware, contour, movingMassKg, machining, spindleKey: components.spindle };
}
