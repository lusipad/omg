import library from "../public/modelica/motor-library.json";
import machineDefinition from "../public/assemblies/cnc-factory/contour-template.device.json";
import { deviceCompositionClosure, getDeviceParts } from "./device-composition";
import { compositionPath, deriveDeviceCompositions } from "./device-composition-edit";
import { parseFactoryLayout, type FactoryLayout, type FactoryResource } from "./factory";
import { applyFactoryStructureRevision } from "./factory-structure";
import { resolveFixture } from "./cnc-hardware";
import { resolveDriver, resolveGuide, resolveScrew, workshopKind } from "./machine-parts";
import { resolveMachining } from "./machining";
import { measureMachinedPart } from "./machining-spec";
import { packageIdentityFields } from "./package-identity";
import { resolveSpindle } from "./spindle-run";
import { packageKey, parseDevicePackage, type DevicePackage, type ModelReference, type MotorAxisPort } from "./twin-device";
import { installPackage, type TwinWorkspace } from "./twin-simulation";

type PartRole = "stator" | "rotor" | "bearing";
export const DRIVE_MOTOR_FIT = "GY-ATOM-FOC";
// Uq、Iq 同比缩放，使 1.5 Uq Iq = UI。
export const DQ_SCALE = Math.sqrt(2 / 3);
const roleName = { stator: "定子", rotor: "转子", bearing: "轴承" } as const;
const portFields = ["leadMmPerRev", "tableMassKg", "driveVoltageLimitV", "driveCurrentLimitA",
  "driveSpeedLimitRpm", "driveReferenceInertiaKgM2", "currentGainOhm"] as const;
type Geometry = "statorBoreMm" | "rotorDiameterMm" | "bearingSeatMm" | "boreMm";
type PartRating<R extends PartRole> = keyof (typeof library.components)[R]["parameters"] & string;
type MotorKey = Exclude<PartRating<"stator"> | PartRating<"rotor"> | PartRating<"bearing">, Geometry> | "bearingCount";
export type MotorAxisParameters = Record<keyof typeof library.assembly.parameters, number>;
export interface MotorParameterSource {
  kind: "part" | "slot" | "axis" | "command";
  /** Relative to the motor when resolved alone, or to the installed CNC when testing an axis. */
  path: string[]; packagePath: string[]; packageKey: string; field: string; value: number; unit: string;
  slotQuantities?: { parentKey: string; slotId: string; quantity: number }[];
  contributors?: { path: string[]; packageKey: string; value: number }[];
}
export interface ServoMotorSelection {
  manufacturer: string; model: string; revision: string; statorKey: string; rotorKey: string; bearingKey: string;
}

function requireRef(actual: ModelReference, id: string, label: string) {
  if (actual.id !== id || actual.version !== library.version) {
    throw new Error(`${label}引用的模型 ${actual.id} @ ${actual.version} 当前不可用。需要 ${id} @ ${library.version}。`);
  }
}

function occurrence(ws: TwinWorkspace, key: string, path: readonly string[]) {
  const trail = compositionPath(ws.packages, key, path);
  const slotQuantities: NonNullable<MotorParameterSource["slotQuantities"]> = [];
  let quantity = 1;
  for (const [i, id] of path.entries()) {
    const count = getDeviceParts(trail[i]).find(part => part.id === id)!.quantity;
    slotQuantities.push({ parentKey: packageKey(trail[i]), slotId: id, quantity: count });
    quantity *= count;
    if (!Number.isSafeInteger(quantity)) throw new Error(`槽位 ${path.join(" / ")} 的数量超出物理模型可表示范围。`);
  }
  return { part: trail[trail.length - 1], quantity, packagePath: trail.map(packageKey), slotQuantities };
}

function readPart<R extends PartRole>(ws: TwinWorkspace, motor: DevicePackage, role: R, path: string[],
  rootPath: string[], rootPackages: string[]) {
  const found = occurrence(ws, packageKey(motor), path);
  const part = found.part, declaration = part.motorPhysics;
  const fullPath = [...rootPath, ...path], packagePath = [...rootPackages, ...found.packagePath];
  const label = `${fullPath.join(" / ")} 的${roleName[role]}“${part.model} @ ${part.revision}”`;
  if (declaration?.kind !== role) throw new Error(`${label}缺少对应的电机部件模型。`);
  requireRef(declaration.modelRef, library.components[role].id, label);
  if (declaration.fit !== motor.motorPhysics?.fit) throw new Error(`${label}的配合接口 ${declaration.fit} 与电机的 ${motor.motorPhysics?.fit} 不一致。`);
  if (role !== "bearing" && found.quantity !== 1) throw new Error(`${label}的安装路径需要恰好一个${roleName[role]}。`);
  const ratings = part.composition?.ratings, origins: Record<string, MotorParameterSource> = {};
  for (const [key, spec] of Object.entries(library.components[role].parameters)) {
    const rating = ratings?.[spec.field];
    if (!rating) throw new Error(`${label}缺少 ${spec.field}（${spec.unit}），请补充实测值或设备资料。`);
    if (rating.unit !== spec.unit) throw new Error(`${label}的 ${spec.field} 单位为 ${rating.unit}，模型需要 ${spec.unit}。`);
    if (!Number.isFinite(rating.value) || (key === "bearingViscousNmS" ? rating.value < 0 : rating.value <= 0)) {
      throw new Error(`${label}的 ${spec.field} 必须是${key === "bearingViscousNmS" ? "非负" : "正"}有限数（${spec.unit}）。`);
    }
    if ((key === "windingTurns" || key === "polePairs") && !Number.isSafeInteger(rating.value)) {
      throw new Error(`${label}的 ${spec.field} 必须为正整数。`);
    }
    if (key === "windingFactor" && rating.value > 1) throw new Error(`${label}的绕组系数须在 (0, 1] 范围内。`);
    origins[key] = { kind: "part", packageKey: packageKey(part), path: fullPath, packagePath, field: spec.field, unit: spec.unit, value: rating.value };
  }
  return { ...found, ratings: origins as Record<PartRating<R>, MotorParameterSource> };
}

function numericValues<K extends string>(sources: Record<K, MotorParameterSource>): Record<K, number> {
  return Object.fromEntries(Object.entries<MotorParameterSource>(sources).map(([name, source]) => [name, source.value])) as Record<K, number>;
}

function motorParts(ws: TwinWorkspace, motor: DevicePackage, path: string[], prefixPackages: string[]) {
  const physics = motor.motorPhysics;
  if (physics?.kind !== "motor") throw new Error(`“${motor.model} @ ${motor.revision}”缺少可求解的伺服电机声明，请先组装电机。`);
  requireRef(physics.modelRef, library.components.motor.id, "电机");
  const { missing } = deviceCompositionClosure(ws.packages, [packageKey(motor)]);
  if (missing.length) throw new Error(`电机缺少部件修订 ${missing.join("、")}`);
  const s = readPart(ws, motor, "stator", physics.statorPath, path, prefixPackages);
  const r = readPart(ws, motor, "rotor", physics.rotorPath, path, prefixPackages);
  const b = readPart(ws, motor, "bearing", physics.bearingPath, path, prefixPackages);
  const { statorBoreMm, ...stator } = s.ratings;
  const { rotorDiameterMm, bearingSeatMm, polePairs, ...rotor } = r.ratings;
  if (stator.polePairs.value !== polePairs.value) throw new Error(`定子与转子的极对数不匹配（${stator.polePairs.value} / ${polePairs.value}）。`);
  if (rotorDiameterMm.value >= statorBoreMm.value) throw new Error(`转子外径 ${rotorDiameterMm.value} mm 须小于定子内径 ${statorBoreMm.value} mm，以留出气隙。`);
  if (bearingSeatMm.value !== b.ratings.boreMm.value) throw new Error(`转子名义轴颈 ${bearingSeatMm.value} mm 与轴承内径 ${b.ratings.boreMm.value} mm 不匹配。`);
  const bearing = b.ratings.bearingViscousNmS;
  const sources: Record<MotorKey, MotorParameterSource> = { ...stator, ...rotor, bearingViscousNmS: bearing,
    bearingCount: { ...bearing, kind: "slot", field: "quantity", unit: "1", value: b.quantity, slotQuantities: b.slotQuantities } };
  const parameters = numericValues(sources);
  const torquePerAmp = 1.5 * parameters.polePairs * parameters.windingTurns * parameters.windingFactor * parameters.rotorFluxWb;
  const peakTorque = torquePerAmp * parameters.windingCurrentLimitA;
  if (!(peakTorque > 0) || !Number.isFinite(peakTorque) || !Number.isFinite(parameters.bearingViscousNmS * parameters.bearingCount)) {
    throw new Error("所选绕组、转子或轴承组的组合参数超出模型可表示的数值范围。");
  }
  return { motor, stator: s.part, rotor: r.part, bearing: b.part, sources, parameters };
}

export function resolveServoMotor(workspace: TwinWorkspace, motorKey: string) {
  const motor = workspace.packages.find(pkg => packageKey(pkg) === motorKey);
  if (!motor) throw new Error(`请先安装所选电机修订 ${motorKey}。`);
  return motorParts(workspace, motor, [], []);
}

/** Create a reusable device definition. All ratings remain on their named part revisions. */
export function buildServoMotor(workspace: TwinWorkspace, selection: ServoMotorSelection): DevicePackage {
  const { manufacturer, model, revision, statorKey, rotorKey, bearingKey } = selection;
  const fit = workspace.packages.find(pkg => packageKey(pkg) === statorKey)?.motorPhysics?.fit;
  if (!fit) throw new Error("请选择已安装且声明配合接口的定子修订。");
  const device = parseDevicePackage({
    schemaVersion: 1, manufacturer, model, revision, ports: [], rules: [],
    source: { kind: "local", url: "", title: "设备库伺服电机装配", locator: model,
      excerpt: "组成清单记录定子、转子与一对轴承的安装槽及精确修订。电气、惯量与阻尼参数取自各部件资料。" },
    composition: { kind: "assembly", shape: "shaft", parts: [
      { id: "stator", label: "定子", packageKey: statorKey, quantity: 1 },
      { id: "rotor", label: "转子", packageKey: rotorKey, quantity: 1 },
      { id: "bearing", label: "支承轴承", packageKey: bearingKey, quantity: 2 },
    ] },
    motorPhysics: { kind: "motor", fit, modelRef: { id: library.components.motor.id, version: library.version },
      statorPath: ["stator"], rotorPath: ["rotor"], bearingPath: ["bearing"] },
  });
  resolveServoMotor(installPackage(workspace, device), packageKey(device));
  return device;
}

export function factoryMotorMount(workspace: TwinWorkspace, layout: FactoryLayout, resourceId: string, axisId: string) {
  const resource = layout.resources.find(item => item.id === resourceId);
  if (!resource) throw new Error(`工厂中没有设备实例 ${resourceId}。`);
  const root = workspace.packages.find(pkg => packageKey(pkg) === resource.packageKey);
  if (!root) throw new Error(`“${resource.name}”引用的设备修订尚未安装。`);
  const port = root.axisPorts?.find(p => p.id === axisId);
  if (!port) throw new Error(`“${root.model} @ ${root.revision}”未声明调试轴 ${axisId}。`);
  return inspectMotorAxisPort(workspace, resource, root, port);
}

export function inspectMotorAxisPort(workspace: TwinWorkspace, resource: FactoryResource, root: DevicePackage, port: MotorAxisPort) {
  requireRef(port.modelRef, library.assembly.id, port.name);
  const occurrenceAtAxis = occurrence(workspace, resource.packageKey, port.path), axis = occurrenceAtAxis.part;
  const slots = getDeviceParts(axis);
  const slot = slots.find(p => p.id === port.motorSlot), installedPath = [...port.path, port.motorSlot];
  if (!slot) throw new Error(`${root.model} / ${installedPath.join(" / ")} 缺少电机安装槽。`);
  if (occurrenceAtAxis.quantity !== 1 || slot.quantity !== 1) throw new Error(`“${port.name}”的电机安装路径包含成组槽位，请先拆出一个独立轴和电机位置。`);
  const local = axis.axisPorts?.find(p => p.id === "feed" && !p.path.length && p.motorSlot === port.motorSlot);
  const rail = local && slots.find(p => p.id === "guide");
  if (rail && (rail.quantity !== 1 || slots.some(p => p.id === "rails" || p.id === "shoes"))) {
    throw new Error("导轨组只能安装一套，不可重复安装轨身或滑块。");
  }
  const guide = rail && { ...resolveGuide(workspace, rail.packageKey), packageKey: rail.packageKey };
  const fixture = root.contour?.axes.y === port.id;
  const station = fixture ? "fixture" : root.contour?.axes.z === port.id ? "spindle" : undefined;
  const item = station && getDeviceParts(root).find(p => p.id === station);
  const payloadSlot = local && slots.find(p => p.id === "payload");
  if (payloadSlot && payloadSlot.quantity !== 1) throw new Error("随台加工件安装位只允许装一件成品。");
  const payload = payloadSlot && { path: [...port.path, "payload"], packageKey: payloadSlot.packageKey,
    value: payloadMassKg(workspace, payloadSlot.packageKey) };
  const loads: NonNullable<MotorParameterSource["contributors"]> = [];
  let extra = "";
  if (item && workshopKind(workspace.packages.find(pkg => packageKey(pkg) === item.packageKey)) === station) {
    if (item.quantity !== 1) throw new Error("每个自制夹具或主轴安装位只能装一套。");
    const { massKg } = fixture ? resolveFixture(workspace, item.packageKey) : resolveSpindle(workspace, item.packageKey);
    loads.push({ path: [item.id], packageKey: item.packageKey, value: massKg });
    extra = `${fixture ? "Y 轴另带夹具" : "Z 轴另带主轴总成"} ${massKg.toFixed(5)} kg。`;
  }
  if (resource.machining && station) {
    const process = resolveMachining(workspace, resource.machining);
    const part = fixture ? process.stock : process.tool;
    loads.push({ path: ["machining", fixture ? "stock" : "tool"], packageKey: part.key, value: part.massKg });
    extra += `${fixture ? "装夹毛坯" : "夹持刀具"} ${part.massKg.toFixed(5)} kg。`;
  }
  // 新轴的根端口给出净移动质量，旧轴只有机床上的基础工况。每次只叠加当前装件一次。
  const base = local ?? port;
  if (loads.length || (local && axis.manufacturer === "构元自造")) {
    const tableKey = slots.find(p => p.id === "table")?.packageKey;
    const table = workspace.packages.find(p => packageKey(p) === tableKey)?.feed;
    const source = local && table?.kind === "moving-table" ? feedAxisSource(local.leadMmPerRev, table.massKg,
      guide, local.fit === DRIVE_MOTOR_FIT, slots.some(p => p.id === "driver"), payload?.value) : base.source;
    port = { ...port, tableMassKg: loads.reduce((kg, item) => kg + item.value, base.tableMassKg), source: source + extra };
  }
  return { resource, root, port, axis, local, loads, payload, guide, motorKey: slot.packageKey, motor: workspace.packages.find(p => packageKey(p) === slot.packageKey),
    installedPath, packagePath: occurrenceAtAxis.packagePath };
}

export function motorDriveLimits(motor: DevicePackage) {
  function rating(key: string, unit: string) {
    const entry = motor.parameters?.[key];
    if (!entry || entry.status === "pending" || entry.unit !== unit || typeof entry.value !== "number" || entry.value <= 0) {
      throw new Error(`请核对电机参数 ${key}（${unit}）。`);
    }
    return entry.value;
  }
  return {
    driveVoltageLimitV: rating("busVoltageV", "V") * DQ_SCALE,
    driveCurrentLimitA: rating("ratedCurrentA", "A") * DQ_SCALE,
    driveSpeedLimitRpm: rating("electricalRatedRpm", "rpm"),
  };
}

function checkAxisFit(motor: DevicePackage, port: MotorAxisPort) {
  if (motor.motorPhysics?.fit !== port.fit) throw new Error(`电机配合接口 ${motor.motorPhysics?.fit ?? "未声明"} 与 ${port.name} 的 ${port.fit} 不匹配。`);
}

export function payloadMassKg(workspace: TwinWorkspace, key: string) {
  const pkg = workspace.packages.find(p => packageKey(p) === key);
  if (!pkg?.machined || pkg.composition?.kind !== "leaf") throw new Error("随台安装需要已入库的加工件修订。");
  const { massKg } = measureMachinedPart(pkg.machined);
  const mass = pkg.parameters?.massKg;
  if (mass?.status !== "derived" || mass.unit !== "kg" || mass.value !== massKg) throw new Error("加工件净重与加工面不符。");
  return massKg;
}

export function feedAxisSource(leadMmPerRev: number, tableMassKg: number, guide: ReturnType<typeof resolveGuide> | undefined,
  atom: boolean, driver: boolean, payloadKg = 0) {
  return `理想直驱 · 导程 ${leadMmPerRev} mm/rev · 工作台 ${tableMassKg} kg。` +
    (guide ? `导轨移动件 ${guide.movingMassKg.toFixed(4)} kg，可用行程 ${guide.travelMm} mm。` : "") +
    (payloadKg ? `随台加工件 ${payloadKg.toFixed(6)} kg。` : "") +
    (atom ? "控制器参考惯量假设为 5e-6 kg·m²。" : "沿用教学轴控制整定。") +
    (driver ? "外置驱动器与电机同时限幅。" : "");
}

export function feedDriveSettings(ws: TwinWorkspace, motor: DevicePackage, driverKey?: string) {
  // 默认增益和教学电机限幅都取原始工况，避免沿用已经拆下的驱动器。
  const reference = machineDefinition.axisPorts[0];
  const limits = motor.motorPhysics?.fit === DRIVE_MOTOR_FIT ? motorDriveLimits(motor) : {
    driveVoltageLimitV: reference.driveVoltageLimitV, driveCurrentLimitA: reference.driveCurrentLimitA, driveSpeedLimitRpm: reference.driveSpeedLimitRpm,
  };
  if (!driverKey) return { ...limits, currentGainOhm: reference.currentGainOhm };
  const driver = resolveDriver(ws, driverKey);
  return {
    driveVoltageLimitV: Math.min(driver.driveVoltageLimitV, limits.driveVoltageLimitV),
    driveCurrentLimitA: Math.min(driver.driveCurrentLimitA, limits.driveCurrentLimitA),
    driveSpeedLimitRpm: Math.min(driver.driveSpeedLimitRpm, limits.driveSpeedLimitRpm),
    currentGainOhm: driver.currentGainOhm,
  };
}

/** 换型时同时更新电机槽、独立轴端口和机床上的对应端口。 */
export function deriveMotorMounts(workspace: TwinWorkspace, root: DevicePackage,
  mounts: ReturnType<typeof inspectMotorAxisPort>[], motor: DevicePackage, revision: string,
  ports = root.axisPorts!, contour = root.contour) {
  const motorKey = packageKey(motor);
  const updates = new Map<string, ReturnType<typeof feedDriveSettings>>();
  const edits = mounts.flatMap(({ axis, port, motorKey: previous }) => {
    checkAxisFit(motor, port);
    if (previous === motorKey) return [];
    const composition = axis.composition;
    if (composition?.kind !== "assembly") throw new Error(`“${port.name}”的电机槽由机械安装点维护，请核对轴装配关系。`);
    const driverKey = composition.parts.find(p => p.id === "driver")?.packageKey;
    const limits = motor.motorPhysics?.fit === DRIVE_MOTOR_FIT ? feedDriveSettings(workspace, motor, driverKey) : undefined;
    if (limits) updates.set(port.id, limits);
    const parts = composition.parts.map(slot => slot.id === port.motorSlot ? { ...slot, packageKey: motorKey } : slot);
    const axisPorts = limits && axis.axisPorts?.map(p =>
      !p.path.length && p.motorSlot === port.motorSlot ? { ...p, ...limits } : p);
    return [{ path: port.path, composition: { ...composition, parts }, axisPorts }];
  });
  const axisPorts = ports.map(p => ({ ...p, ...updates.get(p.id) }));
  return deriveDeviceCompositions(workspace, packageKey(root), edits, revision, [], { axisPorts, contour });
}

export function installMotorOnFactoryAxis(workspace: TwinWorkspace, layout: FactoryLayout, resourceId: string, axisId: string,
  motorKey: string, newRootRevision: string) {
  const mount = factoryMotorMount(workspace, layout, resourceId, axisId);
  const { motor } = resolveServoMotor(workspace, motorKey);
  if (motorKey === mount.motorKey) return { workspace, layout };
  const derived = deriveMotorMounts(workspace, mount.root, [mount], motor, newRootRevision);
  return applyFactoryStructureRevision(workspace, layout, resourceId, mount.resource.packageKey, derived.workspace, derived.rootKey);
}

export function setMotorAxisTarget(layout: FactoryLayout, resourceId: string, axisId: string, targetMm: number): FactoryLayout {
  const match = layout.resources.find(r => r.id === resourceId);
  if (!match) throw new Error(`工厂中没有设备实例 ${resourceId}。`);
  return parseFactoryLayout({ ...layout, resources: layout.resources.map(r => r !== match ? r : {
    ...r, axisTargetsMm: { ...r.axisTargetsMm, [axisId]: targetMm },
  }) });
}

export function resolveMotorAxis(workspace: TwinWorkspace, layout: FactoryLayout, resourceId: string, axisId: string, targetMm?: number) {
  const mount = factoryMotorMount(workspace, layout, resourceId, axisId);
  return resolveMountedAxis(workspace, mount, targetMm ?? mount.resource.axisTargetsMm?.[axisId] ?? 0);
}

export function hasAxisFasteners(axis: DevicePackage) {
  const parts = getDeviceParts(axis);
  const fitted = (id: string, model: string, quantity: number) =>
    parts.some(p => p.id === id && p.quantity === quantity && packageIdentityFields(p.packageKey)?.[1] === model);
  return fitted("coupling", "COUPLING-SLEEVE", 1) && fitted("bolts", "BOLT-M8", 8);
}

export function resolveMountedAxis(workspace: TwinWorkspace, mount: ReturnType<typeof inspectMotorAxisPort>, command: number) {
  const resourceId = mount.resource.id, axisId = mount.port.id;
  if (!mount.motor) throw new Error(`“${mount.port.name}”的电机修订 ${mount.motorKey} 尚未安装。`);
  const selected = motorParts(workspace, mount.motor, mount.installedPath, mount.packagePath);
  checkAxisFit(selected.motor, mount.port);
  if (!Number.isFinite(command)) throw new Error("目标位移必须为有限的毫米数值。");
  const origin = { path: [] as string[], packagePath: [mount.resource.packageKey], packageKey: mount.resource.packageKey };
  const sources = { ...selected.sources, targetMm: { ...origin, kind: "command", field: `resources.${resourceId}.axisTargetsMm.${axisId}`,
    unit: library.assembly.parameters.targetMm.unit, value: command } } as Record<keyof MotorAxisParameters, MotorParameterSource>;
  for (const field of portFields) sources[field] = { ...origin, kind: "axis", field: `axisPorts.${axisId}.${field}`,
    value: mount.port[field], unit: library.assembly.parameters[field].unit };
  // 独立直线轴自带根端口。装机后仍要核对轴修订与丝杠、滑台的实际选件。
  const { local, loads, guide, payload } = mount;
  const travelMm = guide?.travelMm;
  if (!local && loads.length) {
    sources.tableMassKg.contributors = [
      { path: [], packageKey: mount.resource.packageKey, value: mount.root.axisPorts!.find(p => p.id === axisId)!.tableMassKg }, ...loads,
    ];
  }
  if (local) {
    if (mount.axis.manufacturer === "构元自造" && !hasAxisFasteners(mount.axis)) throw new Error("直线轴需装一件联轴套和八枚安装螺栓。");
    const slots = getDeviceParts(mount.axis);
    const path = mount.port.path;
    const driver = slots.find(p => p.id === "driver");
    if (local.fit !== mount.port.fit || portFields.some(field => field !== "tableMassKg" && local[field] !== mount.port[field])) {
      throw new Error(`${mount.port.name} 的机床端口与所装直线轴修订不一致。`);
    }
    const partSource = (field: keyof MotorAxisParameters, suffix: string[], name: string) => {
      const fullPath = [...path, ...suffix];
      const found = occurrence(workspace, mount.resource.packageKey, fullPath);
      if (found.quantity !== 1) throw new Error(`${fullPath.join("/")} 需要恰好一件。`);
      sources[field] = { ...sources[field], kind: "part", path: fullPath, packageKey: packageKey(found.part),
        packagePath: found.packagePath, field: name };
      return found.part;
    };
    const screw = partSource("leadMmPerRev", ["screw"], "feed.leadMmPerRev");
    const customScrew = workshopKind(screw) === "screw";
    const lead = customScrew ? resolveScrew(workspace, packageKey(screw)).leadMmPerRev :
      screw.feed?.kind === "lead-screw" ? screw.feed.leadMmPerRev : undefined;
    if (lead !== local.leadMmPerRev) throw new Error("丝杠导程与轴修订不符。");
    if (customScrew) partSource("leadMmPerRev", ["screw", "shaft"], "leadMmPerRev");
    const table = partSource("tableMassKg", ["table"], "feed.massKg");
    if (table.feed?.kind !== "moving-table") throw new Error("工作台未声明移动质量。");
    const moving = [{ path: [...path, "table"], packageKey: packageKey(table), value: table.feed.massKg }];
    if (guide) {
      if (Math.abs(command) > guide.travelMm) throw new Error(`位移超出导轨可用行程 ${guide.travelMm} mm。`);
      moving.push({ path: [...path, "guide"], packageKey: guide.packageKey, value: guide.movingMassKg });
    }
    if (payload) moving.push(payload);
    moving.push(...loads);
    if (moving.reduce((sum, item) => sum + item.value, 0) !== mount.port.tableMassKg) throw new Error("装配移动质量与轴修订不符。");
    if (moving.length > 1) sources.tableMassKg.contributors = moving;
    if (driver || mount.axis.manufacturer === "构元自造") {
      const settings = feedDriveSettings(workspace, selected.motor, driver?.packageKey);
      for (const field of Object.keys(settings) as (keyof typeof settings)[]) {
        if (settings[field] !== local[field]) throw new Error(`驱动器的 ${field} 与轴修订不符，请重新装配直线轴。`);
      }
    }
    if (driver) {
      partSource("currentGainOhm", ["driver", "controller"], "currentGainOhm");
      partSource("driveVoltageLimitV", ["driver", "supply"], "busV");
      partSource("driveCurrentLimitA", ["driver", "shunt"], "resistance");
      partSource("driveSpeedLimitRpm", ["driver", "controller"], "speedRpm");
    }
  }
  const parameters = numericValues(sources);
  const radiusM = parameters.leadMmPerRev / (2000 * Math.PI);
  const targetDeg = command / parameters.leadMmPerRev * 360;
  const reflectedJ = parameters.tableMassKg * radiusM ** 2;
  const tau = parameters.qInductanceH / (parameters.phaseResistanceOhm + parameters.currentGainOhm);
  if (!Number.isFinite(targetDeg) || (command !== 0 && targetDeg === 0) || !(reflectedJ > 0) ||
      !Number.isFinite(reflectedJ + parameters.rotorInertiaKgM2) ||
      !(tau > 0) || !Number.isFinite(tau)) {
    throw new Error("电机、丝杠、工作台或指令组合超出模型可表示的数值范围。");
  }
  return { ...mount, ...selected, parameters, sources, travelMm };
}
