import stock from "../public/assemblies/cnc-factory/project.twin.json";
import { compositionKind, deviceCompositionClosure, getDeviceParts, type DeviceComposition, type DevicePart } from "./device-composition";
import { createLocalLeaf } from "./device-composition-edit";
import { pickUniqueRevision } from "./sandbox-challenges";
import { packageKey, parseDevicePackage, type DevicePackage } from "./twin-device";
import { installPackage, type TwinWorkspace } from "./twin-simulation";

export const componentNames = {
  screw: "滚珠丝杠副", guide: "直线导轨组", driver: "进给驱动器", spindle: "主轴总成",
  frame: "床身与防护", fixture: "气动夹具", control: "整机电控",
};
export type WorkshopKind = keyof typeof componentNames;
const manufacturer = "构元自造";
const rating = (label: string, value: number, unit: string) => ({ label, value, unit });
const mass = (kg: number) => rating("质量", kg, "kg");
const inertia = (j: number) => rating("轴向转动惯量", j, "kg.m2");
const lead = (mm: number) => ({ leadMmPerRev: rating("导程", mm, "mm/rev") });
const length = (mm: number) => rating("长度", mm, "mm");
const stiffness = (value: number) => rating("刚度", value, "N/mm");
const bore = (mm: number) => rating("配合直径", mm, "mm");
const voltage = (v: number) => rating("额定电压", v, "V");

function leaf(model: string, ratings: DeviceComposition["ratings"]) {
  return createLocalLeaf({ manufacturer, model, revision: "1", ratings, note: "造物台教学试算件，数值为名义假设。" });
}

function stockPart(model: string) {
  return parseDevicePackage(stock.packages.find(p => p.model === model)!);
}

const slot = (id: string, label: string, quantity: number, ...options: DevicePackage[]) => ({ id, label, quantity, options });
type Slot = ReturnType<typeof slot>;
const group = (id: string, label: string, quantity: number, ...children: Slot[]) => ({ id, label, quantity, children });
type Entry = Slot | ReturnType<typeof group>;
const recipes = {
  screw: [
    slot("shaft", "丝杠轴", 1, ...[5, 10].map(n => leaf(`丝杠轴 · ${n} mm/转`, lead(n)))),
    slot("nut", "螺母本体", 1, ...[5, 10].map(n => leaf(`滚珠螺母 · ${n} mm/转`, lead(n)))),
    slot("balls", "循环滚珠", 16, stockPart("BALL-3")),
    slot("return", "回流器", 1, leaf("滚珠回流器", {})),
  ],
  guide: [
    slot("rail", "轨身", 2, ...[350, 200].map(n => leaf(`导轨 · ${n} mm`, { lengthMm: length(n) }))),
    slot("block", "滑块本体", 4,
      leaf("标准滑块 · 40 mm", { lengthMm: length(40), massKg: mass(0.18) }),
      leaf("加长滑块 · 60 mm", { lengthMm: length(60), massKg: mass(0.32) })),
    slot("balls", "循环滚珠", 64, leaf("导轨钢球 · 3 mm", { massKg: mass(0.00011) })),
    slot("wipers", "密封刮片", 8, leaf("滑块密封刮片", { massKg: mass(0.004) })),
  ],
  driver: [
    slot("supply", "电源模块", 1, ...[24, 12].map(v => leaf(`直流电源 · ${v} V`, { busV: rating("母线电压", v, "V") }))),
    slot("board", "功率板", 1, stockPart("PCB-POWER")),
    slot("switches", "母线功率管", 2, stockPart("MOSFET")),
    slot("caps", "母线电容", 4, stockPart("CAPACITOR")),
    slot("shunt", "电流采样电阻", 1, ...[20, 100].map(r => leaf(`采样电阻 · ${r} mΩ`, { resistance: rating("阻值", r / 1000, "Ohm") }))),
    slot("controller", "电流环控制器", 1, ...[4, 8].map(g => leaf(`控制芯片 · 增益 ${g} Ω`, {
      currentGainOhm: rating("电流环增益", g, "Ohm"), senseV: rating("采样阈值", 0.1, "V"),
      speedRpm: rating("速度指令上限", 3000, "rpm"),
    }))),
    slot("terminals", "电源端子", 2, stockPart("PLUG")),
  ],
  spindle: [
    slot("motor", "主轴电机", 1),
    slot("shaft", "主轴轴芯", 1, ...[0.35, 0.7].map(kg => leaf(`轴芯 · ${kg * 1000} g`, {
      massKg: mass(kg), inertiaKgM2: inertia(kg * 0.012 ** 2 / 2),
    }))),
    group("bearing", "主轴支承轴承", 2,
      slot("inner", "支承内圈", 1, ...[0.00002, 0.00008].map((d, i) => leaf(i ? "高阻尼内圈" : "标准内圈", {
        massKg: mass(0.016), dampingNmS: rating("单套支承等效阻尼", d, "N.m.s/rad"),
      }))),
      slot("outer", "支承外圈", 1, leaf("主轴支承外圈", { massKg: mass(0.023) })),
      slot("cage", "保持架", 1, leaf("主轴保持架", { massKg: mass(0.004) })),
      slot("balls", "支承钢球", 8, leaf("主轴钢球 · 4 mm", { massKg: mass(0.00026) })),
    ),
    slot("collet", "弹性夹头", 1, leaf("弹性夹头", { massKg: mass(0.06), inertiaKgM2: inertia(0.000004) })),
    slot("drawbar", "拉杆", 1, leaf("主轴拉杆", { massKg: mass(0.12), inertiaKgM2: inertia(0.0000015) })),
  ],
  frame: [
    slot("bed", "床身铸件", 1, ...[[250, 180, 25000], [160, 120, 8000]].map(([x, y, k], i) =>
      leaf(`${i ? "轻型" : "标准"}床身 · ${x} × ${y} mm`, {
        travelXmm: rating("X 行程", x, "mm"), travelYmm: rating("Y 行程", y, "mm"), stiffnessNPerMm: stiffness(k),
      }))),
    slot("column", "立柱", 1, ...[[100, 14000], [70, 7000]].map(([z, k]) =>
      leaf(`立柱 · Z 行程 ${z} mm`, { travelZmm: rating("Z 行程", z, "mm"), stiffnessNPerMm: stiffness(k) }))),
    slot("feet", "调平支脚", 4, ...[8000, 2000].map(k => leaf(`支脚 · ${k} N/mm`, { stiffnessNPerMm: stiffness(k) }))),
    slot("guards", "防护板", 2, stockPart("MACHINE-GUARD")),
    slot("bolts", "连接螺栓", 6, stockPart("BOLT-M8")),
  ],
  fixture: [
    slot("base", "夹具安装座", 1, ...[[90, 2.4], [82, 1.35]].map(([mm, kg]) =>
      leaf(`安装座 · 开口 ${mm} mm`, { openingMm: rating("开口", mm, "mm"), massKg: mass(kg) }))),
    slot("jaws", "夹爪", 2, ...[[10, 0.22], [14, 0.31]].map(([mm, kg]) =>
      leaf(`夹爪 · 厚 ${mm} mm`, { thicknessMm: rating("厚度", mm, "mm"), massKg: mass(kg) }))),
    slot("bolts", "固定螺钉", 4, leaf("夹具螺钉 M4", { massKg: mass(0.006) })),
    group("cylinder", "气缸", 1,
      slot("barrel", "缸筒", 1, ...[[32, 16, 0.38], [20, 8, 0.22]].map(([d, s, kg]) =>
        leaf(`缸筒 · 缸径 ${d} mm · 行程 ${s} mm`, { boreMm: bore(d), strokeMm: rating("行程", s, "mm"), massKg: mass(kg) }))),
      slot("piston", "活塞", 1, ...[[32, 0.08], [20, 0.04]].map(([d, kg]) =>
        leaf(`活塞 · 直径 ${d} mm`, { boreMm: bore(d), massKg: mass(kg) }))),
      slot("rod", "活塞杆", 1, leaf("活塞杆", { massKg: mass(0.07) })),
      slot("seals", "密封圈", 2, leaf("气缸密封圈", { massKg: mass(0.004) })),
    ),
    group("valve", "电磁阀", 1,
      slot("valveBody", "阀体", 1, ...[[60, 0.13], [30, 0.09]].map(([q, kg]) =>
        leaf(`阀体 · ${q} cm³/s`, { flowCm3S: rating("流量", q, "cm3/s"), massKg: mass(kg) }))),
      slot("plunger", "阀芯", 1, leaf("电磁阀阀芯", { massKg: mass(0.018) })),
      slot("coil", "线圈", 1, ...[[24, 0.055], [12, 0.033]].map(([v, kg]) =>
        leaf(`电磁阀线圈 · ${v} V`, { voltageV: voltage(v), massKg: mass(kg) }))),
      slot("spring", "复位弹簧", 1, leaf("电磁阀复位弹簧", { massKg: mass(0.006) })),
    ),
  ],
  control: [
    slot("case", "电控箱壳体", 1, stockPart("CONTROL-HOUSING")),
    slot("cover", "外壳盖板", 1, stockPart("BODY-COVER")),
    slot("wires", "线束", 4, stockPart("CABLE")),
    slot("bolts", "安装螺钉", 8, stockPart("BOLT-M4")),
    group("logic", "逻辑板", 1,
      slot("logicPcb", "逻辑裸板", 1, stockPart("PCB-CTRL")),
      slot("motion", "运动控制器", 1, ...[80000, 30000].map(hz =>
        leaf(`运动控制器 · ${hz / 1000} kHz`, { pulseHz: rating("脉冲频率", hz, "Hz") }))),
      slot("output", "脉冲输出隔离器", 1, ...[10000, 20000].map(n =>
        leaf(`输出隔离器 · ${n} 脉冲/转`, { pulsesPerRev: rating("每转脉冲", n, "pulse/rev") }))),
      slot("resistors", "电阻", 8, stockPart("RESISTOR")),
      slot("logicCaps", "滤波电容", 4, stockPart("CAPACITOR")),
      slot("ports", "接插件", 3, stockPart("PLUG")),
    ),
    group("power", "配电板", 1,
      slot("powerPcb", "配电裸板", 1, stockPart("PCB-POWER")),
      slot("supply", "柜内电源", 1, ...[24, 12].map(v => leaf(`柜内电源 · ${v} V`, { voltageV: voltage(v) }))),
      slot("breaker", "配电保护开关", 1, leaf("配电保护开关", {})),
      slot("powerCaps", "电源电容", 4, stockPart("CAPACITOR")),
      slot("terminals", "接线端子", 2, stockPart("PLUG")),
    ),
  ],
} satisfies Record<WorkshopKind, Entry[]>;

export function workshopKind(device: DevicePackage | undefined): WorkshopKind | undefined {
  if (device?.manufacturer !== manufacturer || device.composition?.kind !== "assembly") return;
  return (Object.keys(componentNames) as WorkshopKind[]).find(kind => componentNames[kind] === device.model);
}

function positions(project: TwinWorkspace, kind: WorkshopKind) {
  return recipes[kind].flatMap(entry => {
    const grouped = "children" in entry;
    return (grouped ? entry.children : [entry]).map(({ id, label, quantity, options }) => {
      const parts = id === "motor" ? project.packages.filter(p => p.motorPhysics?.kind === "motor") : options;
      return { id, label, quantity: grouped ? quantity * entry.quantity : quantity, groupLabel: grouped ? entry.label : undefined, options: parts };
    });
  });
}

export function componentSlots(project: TwinWorkspace, kind: WorkshopKind) {
  return positions(project, kind).map(({ options, ...slot }) => ({
    ...slot, options: options.map(pkg => ({
      key: packageKey(pkg), label: slot.id === "motor" ? `${pkg.model} · ${pkg.revision} · ${pkg.manufacturer}` : pkg.model,
    })),
  }));
}

export function readRating(pkg: DevicePackage, field: string, unit: string): number {
  const entry = pkg.composition?.ratings?.[field];
  if (!entry || entry.unit !== unit || !Number.isFinite(entry.value) || entry.value <= 0) {
    throw new Error(`请核对 ${pkg.model} 的 ${field}（${unit}）。`);
  }
  return entry.value;
}

function bearingRatings(parts: Record<string, DevicePackage>, children: DevicePart[]) {
  const kg = children.reduce((sum, { id, quantity }) => sum + readRating(parts[id], "massKg", "kg") * quantity, 0);
  return { massKg: mass(kg), dampingNmS: rating("单套支承等效阻尼", readRating(parts.inner, "dampingNmS", "N.m.s/rad"), "N.m.s/rad") };
}

export function draftComponentParts(project: TwinWorkspace, kind: WorkshopKind, choices: Record<string, string>) {
  let workspace = project;
  const selected: Record<string, DevicePackage> = {};
  const parts: DevicePart[] = [];
  for (const { id, label, quantity, groupLabel, options } of positions(project, kind)) {
    if (!choices[id]) continue;
    const pkg = options.find(p => packageKey(p) === choices[id]);
    if (!pkg) throw new Error(`请为${componentNames[kind]}选择${label}。`);
    workspace = installPackage(workspace, pkg);
    selected[id] = pkg;
    parts.push({ id, label: groupLabel ? `${groupLabel} / ${label}` : label, quantity, packageKey: packageKey(pkg) });
  }
  return { workspace, selected, parts };
}

export function buildComponent(project: TwinWorkspace, kind: WorkshopKind, choices: Record<string, string>) {
  const draft = draftComponentParts(project, kind, choices);
  let workspace = draft.workspace;
  const select = ({ id, label, quantity }: Slot) => {
    if (!draft.selected[id]) throw new Error(`请为${componentNames[kind]}选择${label}。`);
    return { id, label, quantity, packageKey: packageKey(draft.selected[id]) };
  };
  const install = (model: string, components: DevicePart[], ratings?: DeviceComposition["ratings"]) => {
    const pkg = pickUniqueRevision(workspace.packages, parseDevicePackage({
      schemaVersion: 1, manufacturer, model, revision: "R1", ports: [], rules: [],
      source: { kind: "local", url: "", title: "基础件装配", locator: model, excerpt: "各槽位锁定零件修订和实际用量，参数供教学试算。" },
      composition: { kind: "assembly", parts: components, ratings },
    }));
    workspace = installPackage(workspace, pkg);
    return packageKey(pkg);
  };
  const parts: DevicePart[] = [], groups: DevicePart[] = [];
  for (const entry of recipes[kind]) {
    if ("children" in entry) {
      const { id, label, quantity } = entry;
      const children = entry.children.map(select);
      const ratings = id === "bearing" ? bearingRatings(draft.selected, children) : undefined;
      groups.push({ id, label, quantity, packageKey: install(label, children, ratings) });
    } else parts.push(select(entry));
  }
  const componentKey = install(componentNames[kind], [...parts, ...groups]);
  if (kind === "screw") resolveScrew(workspace, componentKey);
  else resolveComponentParts(workspace, componentKey, kind);
  return { workspace, componentKey };
}

export function resolveComponentParts(ws: TwinWorkspace, key: string, kind: WorkshopKind): Record<string, DevicePackage> {
  const installed = new Map(ws.packages.map(p => [packageKey(p), p]));
  const root = installed.get(key);
  if (!root || workshopKind(root) !== kind) throw new Error(`未安装所选的${componentNames[kind]}修订。`);
  const { missing } = deviceCompositionClosure(ws.packages, [key]);
  if (missing.length) throw new Error(`缺少部件修订 ${missing.join("、")}`);
  const result: Record<string, DevicePackage> = {};
  function resolve(device: DevicePackage, entries: Entry[]) {
    const slots = getDeviceParts(device);
    if (slots.length !== entries.length) throw new Error(`${device.model}安装位不完整。`);
    for (const entry of entries) {
      const { id, label, quantity } = entry;
      const part = slots.find(s => s.id === id);
      if (!part || part.quantity !== quantity) throw new Error(`${label}的安装位置或数量不符。`);
      const pkg = installed.get(part.packageKey)!;
      if ("children" in entry) {
        if (pkg.manufacturer !== manufacturer || pkg.model !== label || pkg.composition?.kind !== "assembly") {
          throw new Error(`${label}的总成修订与安装位不匹配。`);
        }
        resolve(pkg, entry.children);
      } else if (id === "motor" ? pkg.motorPhysics?.kind !== "motor" :
        compositionKind(pkg) !== "leaf" || !entry.options.some(p => packageKey(p) === part.packageKey)) {
        throw new Error(`${label}的修订与安装位不匹配。`);
      }
      result[id] = pkg;
    }
  }
  resolve(root, recipes[kind]);
  if (kind === "fixture" && readRating(result.barrel, "boreMm", "mm") !== readRating(result.piston, "boreMm", "mm")) {
    throw new Error("缸筒与活塞的配合直径不一致。");
  }
  if (kind === "spindle") {
    for (const [name, r] of Object.entries(bearingRatings(result, getDeviceParts(result.bearing)))) {
      if (readRating(result.bearing, name, r.unit) !== r.value) throw new Error("支承轴承与内部件的参数不一致。");
    }
  }
  return result;
}

export function resolveScrew(ws: TwinWorkspace, key: string) {
  const { shaft, nut } = resolveComponentParts(ws, key, "screw");
  const leadMmPerRev = readRating(shaft, "leadMmPerRev", "mm/rev");
  if (readRating(nut, "leadMmPerRev", "mm/rev") !== leadMmPerRev) throw new Error("丝杠轴与螺母的导程不一致。");
  return { leadMmPerRev, shaft };
}

export function resolveGuide(ws: TwinWorkspace, key: string) {
  const parts = resolveComponentParts(ws, key, "guide");
  const travelMm = readRating(parts.rail, "lengthMm", "mm") - 2 * readRating(parts.block, "lengthMm", "mm");
  if (travelMm <= 0) throw new Error("导轨长度不足以安装每轨两个滑块。");
  const movingMassKg = recipes.guide.reduce((kg, { id, quantity }) =>
    id === "rail" ? kg : kg + quantity * readRating(parts[id], "massKg", "kg"), 0);
  return { travelMm, movingMassKg };
}

export function resolveDriver(ws: TwinWorkspace, key: string) {
  const { supply, controller, shunt } = resolveComponentParts(ws, key, "driver");
  return {
    driveVoltageLimitV: readRating(supply, "busV", "V") * Math.sqrt(2 / 3),
    driveCurrentLimitA: readRating(controller, "senseV", "V") / readRating(shunt, "resistance", "Ohm"),
    driveSpeedLimitRpm: readRating(controller, "speedRpm", "rpm"),
    currentGainOhm: readRating(controller, "currentGainOhm", "Ohm"),
  };
}

/** 1 Ω、1 mH 试验负载。先沿电压上限充电，退出饱和后按比例电流环的一阶解计算。 */
export function testDriverCurrent(driver: ReturnType<typeof resolveDriver>, requestA: number) {
  const { driveCurrentLimitA, driveVoltageLimitV: voltage, currentGainOhm: gain } = driver;
  const sign = Math.sign(requestA);
  const command = Math.min(Math.abs(requestA), driveCurrentLimitA);
  const releaseA = Math.max(0, command - voltage / gain);
  const releaseMs = releaseA >= voltage ? Infinity : -Math.log1p(-releaseA / voltage);
  const steady = command * gain / (1 + gain);
  const currentAt1ms = releaseMs >= 1 ? voltage * (1 - Math.exp(-1))
    : steady + (releaseA - steady) * Math.exp(-(1 - releaseMs) * (1 + gain));
  return { commandA: sign * command, currentAt1ms: sign * currentAt1ms, steadyA: sign * Math.min(steady, voltage) };
}
