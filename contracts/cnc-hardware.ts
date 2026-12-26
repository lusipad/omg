import machineDefinition from "../public/assemblies/cnc-factory/contour-template.device.json";
import { getDeviceParts, rollupDeviceParts } from "./device-composition";
import { componentNames, readRating, resolveComponentParts, workshopKind } from "./machine-parts";
import { MILO_STOCK } from "./milo-stock";
import { packageIdentityFields } from "./package-identity";
import { packageKey, type ContourProfile, type DevicePackage, type MotorAxisPort } from "./twin-device";
import type { TwinWorkspace } from "./twin-simulation";

export const CNC_SLOTS = ["frame", "fixture", "control", "spindle"] as const;
export type CncSlot = typeof CNC_SLOTS[number];
export type CncComponents = Partial<Record<CncSlot, string | undefined>>;
export const FRAME_DEFLECTION_UM = 0.3;
export const CLAMP_PRESSURE_MPA = 0.5;

export function resolveFrame(ws: TwinWorkspace, key: string) {
  const { bed, column, feet } = resolveComponentParts(ws, key, "frame");
  const stiffness = (part: DevicePackage) => readRating(part, "stiffnessNPerMm", "N/mm");
  // 四脚并联，再与床身和立柱串联。各向相同的简化静刚度只用于限制指令加速度。
  const stiffnessNPerMm = 1 / (1 / stiffness(bed) + 1 / stiffness(column) + 1 / (4 * stiffness(feet)));
  const travelMm = [readRating(bed, "travelXmm", "mm"), readRating(bed, "travelYmm", "mm"), readRating(column, "travelZmm", "mm")];
  return { key, stiffnessNPerMm, travelMm };
}

export function resolveFixture(ws: TwinWorkspace, key: string) {
  const { base, jaws, barrel, valveBody, coil } = resolveComponentParts(ws, key, "fixture");
  const catalog = new Map(ws.packages.map(p => [packageKey(p), p]));
  const bill = rollupDeviceParts(ws.packages, [{ packageKey: key, quantity: 1 }]);
  const massKg = bill.rows.reduce((sum, part) => sum + Number(part.quantity) * readRating(catalog.get(part.packageKey)!, "massKg", "kg"), 0);
  const jawThicknessMm = readRating(jaws, "thicknessMm", "mm");
  const openingMm = readRating(base, "openingMm", "mm") - 2 * jawThicknessMm;
  const boreMm = readRating(barrel, "boreMm", "mm");
  const strokeMm = readRating(barrel, "strokeMm", "mm");
  const flowCm3S = readRating(valveBody, "flowCm3S", "cm3/s");
  const coilV = readRating(coil, "voltageV", "V");
  return { key, massKg, openingMm, jawThicknessMm, strokeMm, boreMm, flowCm3S, coilV };
}

function fits(fixture: ReturnType<typeof resolveFixture>, width: number) {
  return width <= fixture.openingMm && width >= fixture.openingMm - fixture.strokeMm;
}

export function fixtureTrial(fixture: ReturnType<typeof resolveFixture>, pressureMPa = CLAMP_PRESSURE_MPA, widthMm = MILO_STOCK.heightMm) {
  const { openingMm, strokeMm, boreMm, flowCm3S } = fixture;
  const distanceMm = openingMm - widthMm;
  if (!fits(fixture, widthMm)) {
    throw new Error(`夹具可夹持 ${openingMm - strokeMm}–${openingMm} mm，当前毛坯宽 ${widthMm} mm。请更换安装座、夹爪或气缸。`);
  }
  if (!Number.isFinite(pressureMPa) || pressureMPa <= 0) throw new Error("试算气压必须为正数。");
  const areaMm2 = Math.PI * (boreMm / 2) ** 2;
  // 单动夹爪直推，1 MPa = 1 N/mm²，1 cm³/s = 1 mm³/ms。
  return { pressureMPa, distanceMm, forceN: areaMm2 * pressureMPa, timeMs: areaMm2 * distanceMm / flowCm3S };
}

export function resolveControl(ws: TwinWorkspace, key: string) {
  const { motion, output, supply } = resolveComponentParts(ws, key, "control");
  const pulseHz = readRating(motion, "pulseHz", "Hz");
  const pulsesPerRev = readRating(output, "pulsesPerRev", "pulse/rev");
  return { key, pulseHz, pulsesPerRev, rpm: 60 * pulseHz / pulsesPerRev, voltageV: readRating(supply, "voltageV", "V") };
}

/** 只认实际槽位。无自制件的历史机床继续使用原有端口和轮廓。 */
export function cncComponents(ws: TwinWorkspace, root: DevicePackage): CncComponents {
  const catalog = new Map(ws.packages.map(p => [packageKey(p), p]));
  const slots = getDeviceParts(root);
  const constructed = root.manufacturer === "构元自造" && root.model === "三轴 CNC 机床";
  const result: CncComponents = {};
  for (const id of CNC_SLOTS) {
    const slot = slots.find(p => p.id === id);
    if (!slot) {
      if (constructed) throw new Error(`机床缺少${componentNames[id]}安装位。`);
      continue;
    }
    const pkg = catalog.get(slot.packageKey);
    if (!pkg) throw new Error(`机床缺少${componentNames[id]}修订 ${slot.packageKey}。`);
    const kind = workshopKind(pkg);
    if (!kind) {
      if (constructed) {
        const standard = machineDefinition.composition.parts.find(p => p.id === id)!;
        const [maker, model] = packageIdentityFields(standard.packageKey)!;
        if (pkg.manufacturer !== maker || pkg.model !== model || pkg.composition?.kind !== "assembly") {
          throw new Error(`${componentNames[id]}的安装类型不符。`);
        }
      }
      continue;
    }
    if (kind !== id || slot.quantity !== 1) throw new Error(`${componentNames[id]}的安装类型或数量不符。`);
    result[id] = slot.packageKey;
  }
  return result;
}

export function resolveCncHardware(ws: TwinWorkspace, components: CncComponents, stockWidthMm?: number) {
  if (stockWidthMm !== undefined && CNC_SLOTS.some(id => !components[id])) {
    throw new Error("带载加工需要实装自造床身、气动夹具、整机电控和主轴。");
  }
  const frame = components.frame ? resolveFrame(ws, components.frame) : undefined;
  const fixture = components.fixture ? resolveFixture(ws, components.fixture) : undefined;
  const control = components.control ? resolveControl(ws, components.control) : undefined;
  if (control && fixture && control.voltageV !== fixture.coilV) {
    throw new Error(`柜内电源 ${control.voltageV} V 与夹具线圈 ${fixture.coilV} V 不匹配，请更换电源或线圈。`);
  }
  // 空夹具可先装机。只有选用标准预演时才要求它能夹持默认毛坯。
  const clamp = fixture && (stockWidthMm !== undefined || fits(fixture, MILO_STOCK.heightMm))
    ? fixtureTrial(fixture, CLAMP_PRESSURE_MPA, stockWidthMm) : undefined;
  return { frame, fixture, control, clamp };
}

export type CncHardware = ReturnType<typeof resolveCncHardware>;

/** 行程、脉冲频率和结构变形同时约束原插补器，控制柜不代替各轴驱动器。 */
export function limitMachineMotion(profile: ContourProfile, mounts: readonly { port: MotorAxisPort; guide?: { travelMm: number } }[], hardware: CncHardware) {
  const limited = structuredClone(profile);
  for (const [i, { port, guide }] of mounts.entries()) {
    const travel = Math.min(guide?.travelMm ?? Infinity, hardware.frame?.travelMm[i] ?? Infinity);
    if (i === 2) limited.minMm[i] = Math.max(limited.minMm[i], limited.maxMm[i] - travel);
    else limited.maxMm[i] = Math.min(limited.maxMm[i], limited.minMm[i] + travel);
    if (hardware.frame) {
      const { stiffnessNPerMm } = hardware.frame;
      // k [N/mm] × δ [µm] / m [kg] 数值上等于 mm/s²。
      limited.accelerationMmS2[i] = Math.min(limited.accelerationMmS2[i], stiffnessNPerMm * FRAME_DEFLECTION_UM / port.tableMassKg);
    }
    if (hardware.control) {
      const rpm = Math.min(port.driveSpeedLimitRpm, hardware.control.rpm);
      limited.maxFeedMmMin[i] = Math.min(limited.maxFeedMmMin[i], rpm * port.leadMmPerRev);
    }
  }
  return limited;
}
