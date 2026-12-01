import type { MechanicalAssembly } from "./mechanical-assembly";
import type { PrimitiveFinish, PrimitivePartSpec } from "./primitive-parts";
import type { SandboxBlockDefinition } from "./sandbox-challenges";
import { packageKey, type DevicePackage } from "./twin-device";
import type { TwinWorkspace } from "./twin-simulation";

// ============================================================================
// Layer 2: 能量端口 · 机载锂电母线压降 · 火箭推进剂实时耗尽减重 (MECO) · 绕组热过载与结构载荷裕度
// ============================================================================

export type EnergyBlockId =
  | "energy_battery_6s"
  | "energy_battery_hv"
  | "energy_propellant_tank"
  | "energy_heatsink_fin";

export const ENERGY_BLOCK_IDS: readonly EnergyBlockId[] = [
  "energy_battery_6s",
  "energy_battery_hv",
  "energy_propellant_tank",
  "energy_heatsink_fin",
] as const;

export function isEnergyBlockId(blockId: string): blockId is EnergyBlockId {
  return (ENERGY_BLOCK_IDS as readonly string[]).includes(blockId);
}

export interface BatteryPackSpec {
  readonly blockId: "energy_battery_6s" | "energy_battery_hv";
  readonly name: string;
  readonly cellTopology: string;
  readonly nominalVoltageV: number;
  readonly cutoffVoltageV: number;
  readonly capacityMah: number;
  readonly energyWh: number;
  /** 实验台时间尺度等效可用能量 (J)，使重载试车在 8–20 s 内呈现清晰 SoC 放电与欠压断电 */
  readonly simEffectiveEnergyJ: number;
  readonly internalResistanceOhm: number;
  readonly maxContinuousCurrentA: number;
  readonly dryMassKg: number;
}

export interface PropellantTankSpec {
  readonly blockId: "energy_propellant_tank";
  readonly name: string;
  readonly dryMassKg: number;
  readonly propellantMassKg: number;
  readonly wetMassKg: number;
  /** 实验台等效有效喷气速度 v_eff (m/s)，满足 ṁ = F_thrust / v_eff 在 8–15 s 内真实耗尽触发 MECO */
  readonly effectiveExhaustVelocityMS: number;
}

export interface HeatsinkSpec {
  readonly blockId: "energy_heatsink_fin";
  readonly name: string;
  readonly addedConductanceWPerK: number;
  readonly addedHeatCapacityJPerK: number;
  readonly massKg: number;
}

export const ENERGY_BATTERY_SPECS: Readonly<Record<BatteryPackSpec["blockId"], BatteryPackSpec>> = {
  energy_battery_6s: {
    blockId: "energy_battery_6s",
    name: "6S 高倍率锂电包 (22.2V)",
    cellTopology: "6S1P LiPo",
    nominalVoltageV: 22.2,
    cutoffVoltageV: 18.0,
    capacityMah: 4500,
    energyWh: 99.9,
    simEffectiveEnergyJ: 5200,
    internalResistanceOhm: 0.045,
    maxContinuousCurrentA: 60,
    dryMassKg: 0.34,
  },
  energy_battery_hv: {
    blockId: "energy_battery_hv",
    name: "400V 空天高压动力电池",
    cellTopology: "96S1P SiC-HV",
    nominalVoltageV: 400,
    cutoffVoltageV: 320,
    capacityMah: 3200,
    energyWh: 1280,
    simEffectiveEnergyJ: 11500,
    internalResistanceOhm: 0.08,
    maxContinuousCurrentA: 180,
    dryMassKg: 0.48,
  },
};

export const ENERGY_PROPELLANT_TANK_SPEC: PropellantTankSpec = {
  blockId: "energy_propellant_tank",
  name: "液氧煤油推进剂贮箱 (含推进剂)",
  dryMassKg: 0.22,
  propellantMassKg: 0.88,
  wetMassKg: 1.1,
  effectiveExhaustVelocityMS: 1080,
};

export const ENERGY_HEATSINK_SPEC: HeatsinkSpec = {
  blockId: "energy_heatsink_fin",
  name: "铝合金风冷散热器",
  addedConductanceWPerK: 1.35,
  addedHeatCapacityJPerK: 3.6,
  massKg: 0.085,
};

/**
 * 4 个基础能量 / 推进剂 / 散热原子积木（与 SANDBOX_BLOCKS 同构，可直接并入积木库）
 */
export const SANDBOX_ENERGY_BLOCKS: readonly SandboxBlockDefinition[] = [
  {
    id: "energy_battery_6s",
    category: "actuator",
    name: "6S 高倍率锂电包 (22.2V)",
    subtitle: "22.2V · 4500mAh (99.9Wh) 60A 高倍率锂电，内阻 0.045Ω，重载放电实时呈现母线压降与欠压保护",
    spec: {
      shape: "box",
      widthMm: 108,
      depthMm: 46,
      heightMm: 34,
      finish: "sensor_amber",
    },
    defaultJoint: { type: "fixed" },
    roleHint: "drive",
    behavior: { kind: "moving_table", massKg: ENERGY_BATTERY_SPECS.energy_battery_6s.dryMassKg },
  },
  {
    id: "energy_battery_hv",
    category: "actuator",
    name: "400V 空天高压动力电池",
    subtitle: "400V · 3200mAh (1280Wh) 高压母线电池组，内阻 0.08Ω / 持续 180A，适配电泵液体火箭与重型伺服",
    spec: {
      shape: "cylinder",
      radiusMm: 28,
      lengthMm: 76,
      axis: "z",
      finish: "aerospace_white",
    },
    defaultJoint: { type: "fixed" },
    roleHint: "drive",
    behavior: { kind: "moving_table", massKg: ENERGY_BATTERY_SPECS.energy_battery_hv.dryMassKg },
  },
  {
    id: "energy_propellant_tank",
    category: "frame",
    name: "液氧煤油推进剂贮箱 (含推进剂)",
    subtitle: "干重 0.22 kg + 推进剂 0.88 kg（满载 1.10 kg），按 ṁ = F/v_eff 实时减重移质心，耗尽触发 MECO 熄火",
    spec: {
      shape: "cylinder",
      radiusMm: 32,
      lengthMm: 188,
      axis: "z",
      finish: "aerospace_white",
    },
    defaultJoint: { type: "fixed" },
    roleHint: "frame",
    behavior: { kind: "moving_table", massKg: ENERGY_PROPELLANT_TANK_SPEC.wetMassKg },
  },
  {
    id: "energy_heatsink_fin",
    category: "frame",
    name: "铝合金风冷散热器",
    subtitle: "6063 铝合金密齿风冷散热板，大幅降低电机绕组热阻 R_th，抑制大电流堵转过热关断",
    spec: {
      shape: "plate",
      widthMm: 64,
      depthMm: 52,
      thicknessMm: 14,
      cornerRadiusMm: 4,
      holeDiameterMm: 5,
      holeInsetMm: 8,
      finish: "aluminum",
    },
    defaultJoint: { type: "fixed" },
    roleHint: "frame",
    behavior: { kind: "moving_table", massKg: ENERGY_HEATSINK_SPEC.massKg },
  },
];

// ============================================================================
// 装配体能量拓扑识别 (deriveAssemblyEnergyTopology)
// ============================================================================

export type PowerSourceMode = "onboard_battery" | "bench_tether";

export interface InstalledBatteryNodeInfo {
  readonly nodePath: string;
  readonly label: string;
  readonly spec: BatteryPackSpec;
}

export interface PropellantTankNodeInfo {
  readonly nodePath: string;
  /** 与 mujoco-compiler.ts `body_${nodePath}` 清洗规则一致，便于直接映射 MuJoCo body_mass */
  readonly sanitizedBodyName: string;
  readonly label: string;
  readonly isExplicitEnergyBlock: boolean;
  readonly wetMassKg: number;
  readonly dryMassKg: number;
  readonly propellantMassKg: number;
  /** 该贮箱占整机初始推进剂总量的比例 (0..1) */
  readonly propellantShare: number;
}

export interface AssemblyEnergyTopology {
  readonly powerSourceMode: PowerSourceMode;
  readonly batteries: readonly InstalledBatteryNodeInfo[];
  readonly batteryCount: number;
  readonly nominalBusVoltageV: number;
  readonly cutoffBusVoltageV: number;
  readonly internalResistanceOhm: number;
  readonly maxContinuousCurrentA: number;
  readonly nominalCapacityMah: number;
  readonly nominalEnergyWh: number;
  readonly simBatteryCapacityJ: number;
  readonly powerPromptText: string;

  readonly hasPropellantTank: boolean;
  readonly tankNodes: readonly PropellantTankNodeInfo[];
  readonly totalTankDryMassKg: number;
  readonly initialPropellantMassKg: number;
  readonly effectiveExhaustVelocityMS: number;

  readonly heatsinkCount: number;
  readonly explicitHeatsinkCount: number;
  readonly motorCount: number;
  readonly thrusterCount: number;
  readonly hasElectricPump: boolean;
  readonly maxTotalThrustN: number;

  /** 等效电机相绕组内阻 (Ω)、对流热阻 R_th (K/W) 与热容 C_th (J/K) */
  readonly windingResistanceOhm: number;
  readonly thermalResistanceKPerW: number;
  readonly thermalCapacitanceJPerK: number;

  /** 骨架结构许用峰值载荷阈值 (N)，超出判定为结构过载 */
  readonly frameYieldForceN: number;
  readonly estimatedInitialMassKg: number;
}

const AMBIENT_TEMP_C = 25;
export const THERMAL_DERATE_START_C = 125;
export const THERMAL_TRIP_TEMP_C = 165;
const THERMAL_RECOVERY_TEMP_C = 110;
const BENCH_TETHER_VOLTAGE_V = 24.0;
const BENCH_TETHER_RESISTANCE_OHM = 0.015;
const BASE_WINDING_RESISTANCE_OHM = 0.18;
const BASE_THERMAL_CONDUCTANCE_W_PER_K = 0.6; // R_th_base ≈ 1.67 K/W without heatsink
const BASE_THERMAL_CAPACITANCE_J_PER_K = 3.2;

const FINISH_DENSITY_KG_M3: Record<PrimitiveFinish, number> = {
  aluminum: 2700,
  anodized_black: 2700,
  steel: 7850,
  brass: 8400,
  spindle_red: 5200,
  workpiece_alloy: 2700,
  sensor_amber: 1800,
  rubber_grip: 1250,
  aerospace_white: 1950,
  pearl_crimson: 2400,
  concrete_gray: 2400,
  curtain_glass: 2500,
};

const EXTRUSION_AREA_MM2: Record<string, number> = {
  "2020": 20 * 20,
  "2040": 20 * 40,
  "2080": 80 * 20,
  "4040": 40 * 40,
  "4080": 80 * 40,
};

function sanitizeMjNameLocal(raw: string): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/_{2,}/g, "_")
    .replace(/^_+/, "");
  return cleaned || "item";
}

function estimateNodeMassKg(pkg: DevicePackage | undefined): number {
  const explicit = pkg?.parameters?.massKg;
  if (explicit && explicit.status !== "pending" && typeof explicit.value === "number" && explicit.value > 0) {
    return Math.min(80, Math.max(0.02, explicit.value));
  }
  const spec: PrimitivePartSpec | undefined = pkg?.primitive;
  if (!spec) return 0.15;
  const finish: PrimitiveFinish =
    spec.finish ??
    (spec.shape === "extrusion_profile" || spec.shape === "servo_motor_body"
      ? "anodized_black"
      : spec.shape === "spindle_cutter"
        ? "spindle_red"
        : spec.shape === "linear_rail_block" || spec.shape === "lead_screw" || spec.shape === "bearing_pillow"
          ? "steel"
          : "aluminum");

  const mm3ToM3 = 1e-9;
  let volM3 = 0;
  switch (spec.shape) {
    case "box":
      volM3 = spec.widthMm * spec.depthMm * spec.heightMm * mm3ToM3;
      break;
    case "plate":
      volM3 = spec.widthMm * spec.depthMm * spec.thicknessMm * mm3ToM3;
      break;
    case "cylinder":
      volM3 = Math.PI * spec.radiusMm * spec.radiusMm * spec.lengthMm * mm3ToM3;
      break;
    case "tube":
      volM3 = Math.PI * (spec.outerRadiusMm ** 2 - spec.innerRadiusMm ** 2) * spec.lengthMm * mm3ToM3;
      break;
    case "extrusion_profile":
      volM3 = (EXTRUSION_AREA_MM2[spec.series] ?? 800) * spec.lengthMm * 0.55 * mm3ToM3;
      break;
    case "linear_rail_block":
      volM3 =
        (spec.railLengthMm * spec.railWidthMm * spec.heightMm * 0.45 +
          spec.blockLengthMm * spec.blockWidthMm * spec.heightMm * 0.6) *
        mm3ToM3;
      break;
    case "lead_screw":
      volM3 = Math.PI * (spec.diameterMm / 2) ** 2 * spec.lengthMm * mm3ToM3;
      break;
    case "servo_motor_body":
      volM3 = spec.flangeMm * spec.flangeMm * spec.bodyLengthMm * 0.85 * mm3ToM3;
      break;
    case "spindle_cutter":
      volM3 = Math.PI * (spec.bodyDiameterMm / 2) ** 2 * spec.bodyLengthMm * 0.78 * mm3ToM3;
      break;
    case "angle_bracket":
      volM3 = spec.widthMm * spec.thicknessMm * (spec.legAMm + spec.legBMm) * mm3ToM3;
      break;
    case "bearing_pillow":
      volM3 = spec.widthMm * spec.depthMm * spec.heightMm * 0.65 * mm3ToM3;
      break;
    case "sphere":
      volM3 = (4 / 3) * Math.PI * spec.radiusMm ** 3 * mm3ToM3;
      break;
    case "cone":
      volM3 =
        ((Math.PI *
          spec.lengthMm *
          (spec.radiusBottomMm ** 2 + spec.radiusBottomMm * spec.radiusTopMm + spec.radiusTopMm ** 2)) /
          3) *
        mm3ToM3;
      break;
    case "external_mesh":
      volM3 = spec.approxBoundsMm[0] * spec.approxBoundsMm[1] * spec.approxBoundsMm[2] * 0.5 * mm3ToM3;
      break;
  }
  return Math.min(35, Math.max(0.025, Number((volM3 * FINISH_DENSITY_KG_M3[finish]).toFixed(4))));
}

interface FlatInspectedNode {
  readonly path: string;
  readonly id: string;
  readonly label: string;
  readonly pkg?: DevicePackage;
  readonly jointMode?: "actuated" | "passive" | "velocity";
  readonly coupledTo?: NonNullable<MechanicalAssembly["nodes"][number]["coupledTo"]>;
  readonly thruster?: NonNullable<MechanicalAssembly["nodes"][number]["thruster"]>;
}

function flattenAssemblyNodes(ws: TwinWorkspace, rootAssembly: MechanicalAssembly): FlatInspectedNode[] {
  const catalog = new Map<string, DevicePackage>(ws.packages.map((p) => [packageKey(p), p]));
  const result: FlatInspectedNode[] = [];
  const activeKeys = new Set<string>();

  function visit(def: MechanicalAssembly, prefix: string, depth: number) {
    if (depth > 8) return;
    for (const node of def.nodes) {
      const path = prefix ? `${prefix}/${node.id}` : node.id;
      const pkg = catalog.get(node.packageKey);
      if (pkg?.mechanics?.kind === "assembly") {
        if (activeKeys.has(node.packageKey)) continue;
        activeKeys.add(node.packageKey);
        visit(pkg.mechanics.assembly, path, depth + 1);
        activeKeys.delete(node.packageKey);
        continue;
      }
      result.push({
        path,
        id: node.id,
        label: node.label?.trim() || pkg?.model || node.id,
        pkg,
        jointMode: node.jointMode,
        coupledTo: node.coupledTo,
        thruster: node.thruster,
      });
    }
  }

  visit(rootAssembly, "", 0);
  return result;
}

function matchBatteryNode(node: FlatInspectedNode): BatteryPackSpec | null {
  const idL = node.id.toLowerCase();
  const text = `${node.id} ${node.label} ${node.pkg?.model ?? ""}`;
  const textL = text.toLowerCase();

  // Exclude satellite solar wings (e.g. "折叠砷化镓太阳电池帆板")
  if (text.includes("太阳电池") || text.includes("帆板") || textL.includes("solar")) {
    return null;
  }

  if (idL.startsWith("energy_battery_hv") || (text.includes("400V") && text.includes("电池")) || text.includes("高压动力电池")) {
    return ENERGY_BATTERY_SPECS.energy_battery_hv;
  }

  if (
    idL.startsWith("energy_battery_6s") ||
    text.includes("6S 高倍率锂电") ||
    text.includes("锂电包") ||
    text.includes("锂电池") ||
    text.includes("动力电池") ||
    text.includes("蓄电池") ||
    /(^|[_/-])(battery|lipo)([_/-]|\d|$)/i.test(node.id)
  ) {
    return ENERGY_BATTERY_SPECS.energy_battery_6s;
  }

  return null;
}

const TANK_PLUMBING_EXCLUSION_RE =
  /baffle|挡板|downcomer|输送管|导流管|raceway|管槽|dome|隔框|copv|球瓶|nozzle|喷管|impeller|叶轮|fairing|整流罩|grid_fin|栅格翼/i;

const LEGACY_TANK_ID_RE = /(^|[_/-])(lox_tank|fuel_tank|prop_tank|propellant_tank|tank_cylinder|tank)([_/-]|\d|$)/i;

function matchPropellantTankNode(
  node: FlatInspectedNode,
  massKg: number,
): Omit<PropellantTankNodeInfo, "propellantShare"> | null {
  const idL = node.id.toLowerCase();
  const text = `${node.id} ${node.label} ${node.pkg?.model ?? ""}`;

  if (idL.startsWith("energy_propellant_tank") || text.includes("推进剂贮箱 (含推进剂)")) {
    const wetMassKg = Number(Math.max(0.1, massKg).toFixed(4));
    const dryRatio = ENERGY_PROPELLANT_TANK_SPEC.dryMassKg / ENERGY_PROPELLANT_TANK_SPEC.wetMassKg;
    const dryMassKg = Number((wetMassKg * dryRatio).toFixed(4));
    const propellantMassKg = Number(Math.max(0.05, wetMassKg - dryMassKg).toFixed(4));
    return {
      nodePath: node.path,
      sanitizedBodyName: sanitizeMjNameLocal(`body_${node.path}`),
      label: node.label,
      isExplicitEnergyBlock: true,
      wetMassKg,
      dryMassKg,
      propellantMassKg,
    };
  }

  if (TANK_PLUMBING_EXCLUSION_RE.test(text)) {
    return null;
  }

  const isLegacyTankName =
    LEGACY_TANK_ID_RE.test(node.id) ||
    text.includes("贮箱") ||
    text.includes("推进剂舱") ||
    /lox\s*tank|fuel\s*tank|propellant\s*tank/i.test(text);

  if (!isLegacyTankName || massKg < 0.12) {
    return null;
  }

  // Legacy rocket tank (e.g. tank_cylinder 0.78kg -> ~0.16kg dry + 0.62kg propellant; core_stage 0.65kg + upper_stage 0.22kg)
  const wetMassKg = Number(massKg.toFixed(4));
  const dryMassKg = Number(Math.max(0.04, wetMassKg * 0.205).toFixed(4));
  const propellantMassKg = Number(Math.max(0.05, wetMassKg - dryMassKg).toFixed(4));

  return {
    nodePath: node.path,
    sanitizedBodyName: sanitizeMjNameLocal(`body_${node.path}`),
    label: node.label,
    isExplicitEnergyBlock: false,
    wetMassKg,
    dryMassKg,
    propellantMassKg,
  };
}

function matchHeatsinkKind(node: FlatInspectedNode): "explicit" | "passive_fin" | null {
  const idL = node.id.toLowerCase();
  const text = `${node.id} ${node.label} ${node.pkg?.model ?? ""}`;
  if (idL.startsWith("energy_heatsink_fin") || text.includes("风冷散热器") || text.includes("散热器")) {
    return "explicit";
  }
  if (text.includes("散热筋片") || /heatsink|cooling_fin/i.test(text)) {
    return "passive_fin";
  }
  return null;
}

function isMotorConsumerNode(node: FlatInspectedNode): boolean {
  const idL = node.id.toLowerCase();
  const text = `${node.id} ${node.label} ${node.pkg?.model ?? ""}`;
  if (
    idL.startsWith("bldc_motor") ||
    idL.startsWith("hub_motor") ||
    idL.startsWith("servo_motor") ||
    idL.startsWith("gimbal_servo") ||
    idL.startsWith("linear_actuator") ||
    idL.startsWith("spindle_head") ||
    idL.startsWith("motor_atom_rotor_pm") ||
    node.pkg?.primitive?.shape === "servo_motor_body" ||
    node.pkg?.primitive?.shape === "spindle_cutter" ||
    node.pkg?.servo?.kind === "motor"
  ) {
    return true;
  }
  const joint = node.pkg?.mechanics?.kind === "part" ? node.pkg.mechanics.joint : undefined;
  if (joint && joint.type !== "fixed" && node.jointMode !== "passive" && !node.coupledTo) {
    if (text.includes("电机") || text.includes("伺服") || text.includes("转子") || node.jointMode === "velocity") {
      return true;
    }
  }
  return false;
}

/**
 * 识别整机装配中的机载锂电池（或外接稳压源回退）、推进剂贮箱（含旧版火箭贮箱自动兼容）、风冷散热器、电机与结构裕度。
 */
export function deriveAssemblyEnergyTopology(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
): AssemblyEnergyTopology {
  const flatNodes = flattenAssemblyNodes(ws, assembly);

  const batteries: InstalledBatteryNodeInfo[] = [];
  const rawTanks: Array<Omit<PropellantTankNodeInfo, "propellantShare">> = [];
  let explicitHeatsinkCount = 0;
  let passiveFinCount = 0;
  let motorCount = 0;
  let thrusterCount = 0;
  let hasPumpNozzle = false;
  let hasImpeller = false;
  let maxTotalThrustN = 0;
  let estimatedInitialMassKg = 0;
  let structuralReinforcementBonusN = 0;

  for (const node of flatNodes) {
    const nodeMassKg = estimateNodeMassKg(node.pkg);
    estimatedInitialMassKg += nodeMassKg;

    const batSpec = matchBatteryNode(node);
    if (batSpec) {
      batteries.push({
        nodePath: node.path,
        label: node.label,
        spec: batSpec,
      });
    }

    const tankHit = matchPropellantTankNode(node, nodeMassKg);
    if (tankHit) {
      rawTanks.push(tankHit);
    }

    const sinkKind = matchHeatsinkKind(node);
    if (sinkKind === "explicit") explicitHeatsinkCount++;
    else if (sinkKind === "passive_fin") passiveFinCount++;

    if (isMotorConsumerNode(node)) {
      motorCount++;
    }

    const textL = `${node.id} ${node.label} ${node.pkg?.model ?? ""}`.toLowerCase();
    if (textL.includes("pump_impeller") || textL.includes("impeller") || textL.includes("叶轮")) {
      hasImpeller = true;
    }

    if (node.thruster) {
      thrusterCount++;
      maxTotalThrustN += Math.max(0, node.thruster.maxForceN);
      if (node.thruster.coupleMode === "pump_speed") {
        hasPumpNozzle = true;
      }
    }

    const shape = node.pkg?.primitive?.shape;
    if (shape === "extrusion_profile") structuralReinforcementBonusN += 120;
    else if (shape === "angle_bracket") structuralReinforcementBonusN += 85;
    else if (node.pkg?.primitive?.finish === "steel") structuralReinforcementBonusN += 35;
  }

  // Power source aggregation
  const powerSourceMode: PowerSourceMode = batteries.length > 0 ? "onboard_battery" : "bench_tether";
  let nominalBusVoltageV = BENCH_TETHER_VOLTAGE_V;
  let cutoffBusVoltageV = 18.0;
  let internalResistanceOhm = BENCH_TETHER_RESISTANCE_OHM;
  let maxContinuousCurrentA = 120;
  let nominalCapacityMah = 0;
  let nominalEnergyWh = 0;
  let simBatteryCapacityJ = 0;

  if (batteries.length > 0) {
    const hasHv = batteries.some((b) => b.spec.blockId === "energy_battery_hv");
    nominalBusVoltageV = hasHv
      ? ENERGY_BATTERY_SPECS.energy_battery_hv.nominalVoltageV
      : ENERGY_BATTERY_SPECS.energy_battery_6s.nominalVoltageV;
    cutoffBusVoltageV = hasHv
      ? ENERGY_BATTERY_SPECS.energy_battery_hv.cutoffVoltageV
      : ENERGY_BATTERY_SPECS.energy_battery_6s.cutoffVoltageV;

    let invResistanceSum = 0;
    let totalContA = 0;
    for (const b of batteries) {
      nominalCapacityMah += b.spec.capacityMah;
      nominalEnergyWh += b.spec.energyWh;
      simBatteryCapacityJ += b.spec.simEffectiveEnergyJ;
      totalContA += b.spec.maxContinuousCurrentA;
      invResistanceSum += 1 / Math.max(0.005, b.spec.internalResistanceOhm);
    }
    internalResistanceOhm = Number((1 / invResistanceSum).toFixed(4));
    maxContinuousCurrentA = Number(totalContA.toFixed(1));
    nominalEnergyWh = Number(nominalEnergyWh.toFixed(1));
  }

  const powerPromptText =
    powerSourceMode === "onboard_battery"
      ? `机载锂电供电已激活（${nominalBusVoltageV}V · ${nominalEnergyWh}Wh，内阻 ${internalResistanceOhm}Ω）`
      : "当前由 24V 外接稳压源供电；在自由拼装加装锂电包可开启机载有限电量与欠压断电仿真";

  // Propellant tank aggregation
  const initialPropellantMassKg = Number(
    rawTanks.reduce((acc, t) => acc + t.propellantMassKg, 0).toFixed(4),
  );
  const totalTankDryMassKg = Number(
    rawTanks.reduce((acc, t) => acc + t.dryMassKg, 0).toFixed(4),
  );
  const tankNodes: PropellantTankNodeInfo[] = rawTanks.map((t) => ({
    ...t,
    propellantShare:
      initialPropellantMassKg > 0
        ? Number((t.propellantMassKg / initialPropellantMassKg).toFixed(6))
        : 0,
  }));

  // Thermal aggregation
  const heatsinkCount = explicitHeatsinkCount + passiveFinCount;
  const totalConductanceWPerK =
    BASE_THERMAL_CONDUCTANCE_W_PER_K +
    explicitHeatsinkCount * ENERGY_HEATSINK_SPEC.addedConductanceWPerK +
    passiveFinCount * 0.35;
  const thermalResistanceKPerW = Number((1 / totalConductanceWPerK).toFixed(4));
  const thermalCapacitanceJPerK = Number(
    (
      BASE_THERMAL_CAPACITANCE_J_PER_K +
      explicitHeatsinkCount * ENERGY_HEATSINK_SPEC.addedHeatCapacityJPerK +
      passiveFinCount * 0.6 +
      Math.max(0, motorCount - 1) * 0.85
    ).toFixed(3),
  );

  // Structural yield threshold scaled cleanly to frame architecture & vehicle mass
  const frameYieldForceN = Number(
    Math.max(
      240,
      210 + estimatedInitialMassKg * 65 + structuralReinforcementBonusN + maxTotalThrustN * 1.45,
    ).toFixed(1),
  );

  return {
    powerSourceMode,
    batteries,
    batteryCount: batteries.length,
    nominalBusVoltageV,
    cutoffBusVoltageV,
    internalResistanceOhm,
    maxContinuousCurrentA,
    nominalCapacityMah,
    nominalEnergyWh,
    simBatteryCapacityJ,
    powerPromptText,

    hasPropellantTank: tankNodes.length > 0 && initialPropellantMassKg > 0,
    tankNodes,
    totalTankDryMassKg,
    initialPropellantMassKg,
    effectiveExhaustVelocityMS: ENERGY_PROPELLANT_TANK_SPEC.effectiveExhaustVelocityMS,

    heatsinkCount,
    explicitHeatsinkCount,
    motorCount,
    thrusterCount,
    hasElectricPump: hasPumpNozzle || (hasImpeller && motorCount > 0),
    maxTotalThrustN: Number(maxTotalThrustN.toFixed(2)),

    windingResistanceOhm: BASE_WINDING_RESISTANCE_OHM,
    thermalResistanceKPerW,
    thermalCapacitanceJPerK,

    frameYieldForceN,
    estimatedInitialMassKg: Number(estimatedInitialMassKg.toFixed(4)),
  };
}

// ============================================================================
// 纯函数 / WebWorker 安全实时步进求解器 (createEnergyRuntimeState / stepEnergyRuntime)
// ============================================================================

export type EnergyFaultCode =
  | "none"
  | "brownout"
  | "flameout"
  | "thermal_trip"
  | "structural_overload"
  | "thermal_derate"
  | "low_battery";

export interface EnergyStepInput {
  readonly dtS: number;
  readonly motorMechanicalPowerW: number;
  readonly motorStallCurrentA: number;
  readonly totalPumpThrustN: number;
  readonly peakContactOrJointForceN?: number;
}

export interface EnergyStepSnapshot {
  readonly elapsedTimeS: number;
  readonly powerSourceMode: PowerSourceMode;

  readonly batterySocPct: number;
  readonly remainingEnergyWh: number;
  readonly busVoltageV: number;
  readonly voltageSagV: number;
  readonly busCurrentA: number;
  readonly electricalPowerW: number;
  readonly brownout: boolean;

  readonly hasPropellantTank: boolean;
  readonly propellantRemainingKg: number;
  readonly propellantFraction: number;
  /** 负质量增量 (<= 0)，用于直接叠加到 MuJoCo 贮箱刚体初始质量上实现实时减重与质心漂移 */
  readonly currentTotalMassDeltaKg: number;
  readonly massFlowRateKgS: number;
  readonly flameout: boolean;

  readonly windingTempC: number;
  readonly thermalDerateScale: number;
  readonly thermalTrip: boolean;

  readonly effectiveThrustScale: number;
  readonly effectiveTorqueScale: number;

  readonly structuralLoadPct: number;
  readonly peakForceN: number;
  readonly frameYieldForceN: number;
  readonly structuralOverload: boolean;

  readonly faultCode: EnergyFaultCode;
  readonly faultBadgeLabel: string | null;
  readonly bannerText: string | null;
}

export interface EnergyRuntimeState {
  readonly topology: AssemblyEnergyTopology;
  elapsedTimeS: number;
  remainingBatteryJ: number;
  batterySocPct: number;
  brownout: boolean;
  propellantRemainingKg: number;
  flameout: boolean;
  windingTempC: number;
  thermalTrip: boolean;
  lastSnapshot: EnergyStepSnapshot;
}

function computeThermalDerateScale(tempC: number, tripped: boolean): number {
  if (tripped || tempC >= THERMAL_TRIP_TEMP_C) return 0;
  if (tempC <= THERMAL_DERATE_START_C) return 1;
  const span = THERMAL_TRIP_TEMP_C - THERMAL_DERATE_START_C;
  const progress = Math.max(0, Math.min(1, (tempC - THERMAL_DERATE_START_C) / span));
  // Tapers smoothly from 1.0 at 125°C down to 0.35 just below 165°C, then snaps to 0 on thermalTrip at >=165°C
  return Number((1 - 0.65 * progress).toFixed(4));
}

function resolveFaultAndBanner(params: {
  powerSourceMode: PowerSourceMode;
  batterySocPct: number;
  brownout: boolean;
  flameout: boolean;
  windingTempC: number;
  thermalTrip: boolean;
  structuralOverload: boolean;
  structuralLoadPct: number;
}): {
  faultCode: EnergyFaultCode;
  faultBadgeLabel: string | null;
  bannerText: string | null;
} {
  if (params.brownout) {
    return {
      faultCode: "brownout",
      faultBadgeLabel: "低压断电",
      bannerText: "低压断电：机载锂电 SoC 已耗尽 (0%)，母线欠压切断电机与电泵动力输出。",
    };
  }
  if (params.thermalTrip) {
    return {
      faultCode: "thermal_trip",
      faultBadgeLabel: "过热保护",
      bannerText: `过热保护：电机绕组达 ${params.windingTempC.toFixed(0)}°C 触发绝缘热关断，建议在自由拼装加装铝合金风冷散热器。`,
    };
  }
  if (params.flameout) {
    return {
      faultCode: "flameout",
      faultBadgeLabel: "MECO 耗尽熄火",
      bannerText: "MECO 耗尽熄火：推进剂贮箱余量归零 (0.00 kg)，发动机推力切断为 0 N，进入自由惯性段。",
    };
  }
  if (params.structuralOverload) {
    return {
      faultCode: "structural_overload",
      faultBadgeLabel: "结构过载",
      bannerText: `结构过载：实测峰值接触/关节载荷达许用极限的 ${params.structuralLoadPct.toFixed(0)}%，存在机架屈服风险。`,
    };
  }
  if (params.windingTempC > THERMAL_DERATE_START_C) {
    return {
      faultCode: "thermal_derate",
      faultBadgeLabel: "高温降额",
      bannerText: `绕组高温降额：当前绕组 ${params.windingTempC.toFixed(0)}°C (>125°C)，驱动器正自动线性限幅输出转矩。`,
    };
  }
  if (params.powerSourceMode === "onboard_battery" && params.batterySocPct <= 15) {
    return {
      faultCode: "low_battery",
      faultBadgeLabel: "低电量预警",
      bannerText: `低电量预警：机载锂电剩余 ${params.batterySocPct.toFixed(0)}%，大电流输出下母线压降加剧。`,
    };
  }
  return {
    faultCode: "none",
    faultBadgeLabel: null,
    bannerText: null,
  };
}

function buildInitialSnapshot(topology: AssemblyEnergyTopology): EnergyStepSnapshot {
  const isOnboard = topology.powerSourceMode === "onboard_battery";
  const hasTank = topology.hasPropellantTank;
  return {
    elapsedTimeS: 0,
    powerSourceMode: topology.powerSourceMode,
    batterySocPct: 100,
    remainingEnergyWh: isOnboard ? topology.nominalEnergyWh : 0,
    busVoltageV: topology.nominalBusVoltageV,
    voltageSagV: 0,
    busCurrentA: 0,
    electricalPowerW: 0,
    brownout: false,

    hasPropellantTank: hasTank,
    propellantRemainingKg: hasTank ? topology.initialPropellantMassKg : 0,
    propellantFraction: hasTank ? 1 : 0,
    currentTotalMassDeltaKg: 0,
    massFlowRateKgS: 0,
    flameout: false,

    windingTempC: AMBIENT_TEMP_C,
    thermalDerateScale: 1,
    thermalTrip: false,

    effectiveThrustScale: 1,
    effectiveTorqueScale: 1,

    structuralLoadPct: 0,
    peakForceN: 0,
    frameYieldForceN: topology.frameYieldForceN,
    structuralOverload: false,

    faultCode: "none",
    faultBadgeLabel: null,
    bannerText: null,
  };
}

/**
 * 创建初始能量/热力学/推进剂状态（纯 JSON 字段，可跨 WebWorker 安全传输或复用）
 */
export function createEnergyRuntimeState(topology: AssemblyEnergyTopology): EnergyRuntimeState {
  const initialSnapshot = buildInitialSnapshot(topology);
  return {
    topology,
    elapsedTimeS: 0,
    remainingBatteryJ: topology.simBatteryCapacityJ,
    batterySocPct: 100,
    brownout: false,
    propellantRemainingKg: topology.hasPropellantTank ? topology.initialPropellantMassKg : 0,
    flameout: false,
    windingTempC: AMBIENT_TEMP_C,
    thermalTrip: false,
    lastSnapshot: initialSnapshot,
  };
}

export function resetEnergyRuntimeState(state: EnergyRuntimeState): EnergyStepSnapshot {
  const fresh = buildInitialSnapshot(state.topology);
  state.elapsedTimeS = 0;
  state.remainingBatteryJ = state.topology.simBatteryCapacityJ;
  state.batterySocPct = 100;
  state.brownout = false;
  state.propellantRemainingKg = state.topology.hasPropellantTank ? state.topology.initialPropellantMassKg : 0;
  state.flameout = false;
  state.windingTempC = AMBIENT_TEMP_C;
  state.thermalTrip = false;
  state.lastSnapshot = fresh;
  return fresh;
}

export function readEnergySnapshot(state: EnergyRuntimeState): EnergyStepSnapshot {
  return state.lastSnapshot;
}

/**
 * 推进单个物理或遥测步长，同步更新：
 * 1) 锂电池 SoC、开路电压曲线与内阻压降 V_bus = V_oc(SoC) - I·R_int，耗尽触发 brownout
 * 2) 火箭推进剂质量消耗 ṁ = F_thrust / v_eff、负质量增量 ΔM (<=0) 与 0 kg MECO flameout
 * 3) 电机绕组焦耳热 I²R 与散热器对流冷却 (T - 25)/R_th，125°C 线性降额、165°C 过热关断
 * 4) 峰值接触/关节力相对骨架屈服阈值的结构载荷百分比与过载告警
 */
export function stepEnergyRuntime(
  state: EnergyRuntimeState,
  input: EnergyStepInput,
): EnergyStepSnapshot {
  const topo = state.topology;
  const dtS = Number.isFinite(input.dtS) && input.dtS > 0 ? input.dtS : 0;
  const mechPowerW = Number.isFinite(input.motorMechanicalPowerW)
    ? Math.max(0, input.motorMechanicalPowerW)
    : 0;
  const stallCurrentA = Number.isFinite(input.motorStallCurrentA)
    ? Math.max(0, input.motorStallCurrentA)
    : 0;
  const pumpThrustN = Number.isFinite(input.totalPumpThrustN)
    ? Math.max(0, input.totalPumpThrustN)
    : 0;
  const peakForceN = Number.isFinite(input.peakContactOrJointForceN)
    ? Math.max(0, input.peakContactOrJointForceN ?? 0)
    : 0;

  state.elapsedTimeS = Number((state.elapsedTimeS + dtS).toFixed(6));

  const isOnboard = topo.powerSourceMode === "onboard_battery";
  const powerCut = state.brownout || state.thermalTrip;

  // 1. Electrical demand & Joule heating current
  const driveEfficiency = 0.88;
  // Equivalent motor phase voltage base (24V–48V internal inverter stage) so winding I²R is consistent across 22.2V and 400V buses
  const phaseVoltageBaseV = Math.max(18, Math.min(48, topo.nominalBusVoltageV));
  const activeMechPowerW = powerCut ? 0 : mechPowerW;
  const activeStallCurrentA = powerCut ? 0 : stallCurrentA;
  const loadPhaseCurrentA = activeMechPowerW / (driveEfficiency * phaseVoltageBaseV);
  const windingCurrentA = Math.hypot(activeStallCurrentA, loadPhaseCurrentA * 0.65);

  const jouleHeatW = windingCurrentA * windingCurrentA * topo.windingResistanceOhm;
  const electricalPowerW = powerCut ? 0 : activeMechPowerW / driveEfficiency + jouleHeatW;

  // Open-circuit voltage varies smoothly from 100% nominal at full SoC down to 90% nominal near cutoff
  const socFracBefore = isOnboard ? Math.max(0, Math.min(1, state.batterySocPct / 100)) : 1;
  const openCircuitV = isOnboard
    ? topo.nominalBusVoltageV * (0.9 + 0.1 * socFracBefore)
    : topo.nominalBusVoltageV;

  const maxPeakCurrentA = topo.maxContinuousCurrentA * 2.2;
  const rawBusCurrentA =
    powerCut || openCircuitV <= 0
      ? 0
      : Math.min(maxPeakCurrentA, electricalPowerW / openCircuitV);
  const voltageSagV = rawBusCurrentA * topo.internalResistanceOhm;
  let busVoltageV = Math.max(
    isOnboard ? topo.cutoffBusVoltageV * 0.72 : 12,
    openCircuitV - voltageSagV,
  );

  // Update battery SoC in onboard mode
  if (isOnboard && dtS > 0 && electricalPowerW > 0 && !state.brownout) {
    const consumedJ = electricalPowerW * dtS;
    state.remainingBatteryJ = Math.max(0, state.remainingBatteryJ - consumedJ);
    if (state.remainingBatteryJ <= 1e-6 || topo.simBatteryCapacityJ <= 0) {
      state.remainingBatteryJ = 0;
      state.batterySocPct = 0;
      state.brownout = true;
      busVoltageV = topo.cutoffBusVoltageV;
    } else {
      state.batterySocPct = Number(
        Math.max(0, Math.min(100, (state.remainingBatteryJ / topo.simBatteryCapacityJ) * 100)).toFixed(2),
      );
    }
  } else if (!isOnboard) {
    state.batterySocPct = 100;
    state.brownout = false;
  }

  // 2. Winding thermal integration (exact analytical first-order exponential step)
  if (dtS > 0) {
    const rTh = topo.thermalResistanceKPerW;
    const cTh = topo.thermalCapacitanceJPerK;
    const tauS = Math.max(1e-4, rTh * cTh);
    const steadyTempC = AMBIENT_TEMP_C + jouleHeatW * rTh;
    const decay = Math.exp(-dtS / tauS);
    state.windingTempC = Math.max(
      AMBIENT_TEMP_C,
      steadyTempC + (state.windingTempC - steadyTempC) * decay,
    );

    if (state.windingTempC >= THERMAL_TRIP_TEMP_C) {
      state.thermalTrip = true;
    } else if (state.thermalTrip && state.windingTempC <= THERMAL_RECOVERY_TEMP_C) {
      state.thermalTrip = false;
    }
  }

  // 3. Rocket propellant mass-flow depletion & MECO flameout
  let massFlowRateKgS = 0;
  if (topo.hasPropellantTank && topo.initialPropellantMassKg > 0) {
    const pumpBlockedByPower = topo.hasElectricPump && (state.brownout || state.thermalTrip);
    if (!state.flameout && !pumpBlockedByPower && pumpThrustN > 0) {
      massFlowRateKgS = pumpThrustN / Math.max(1, topo.effectiveExhaustVelocityMS);
      if (dtS > 0) {
        const burnedKg = Math.min(state.propellantRemainingKg, massFlowRateKgS * dtS);
        const rem = state.propellantRemainingKg - burnedKg;
        state.propellantRemainingKg = rem <= 1e-6 ? 0 : Number(rem.toFixed(6));
      }
    }
    if (state.propellantRemainingKg <= 0) {
      state.propellantRemainingKg = 0;
      state.flameout = true;
    }
  } else {
    state.propellantRemainingKg = 0;
    state.flameout = false;
  }

  const propellantFraction =
    topo.hasPropellantTank && topo.initialPropellantMassKg > 0
      ? Number(Math.max(0, Math.min(1, state.propellantRemainingKg / topo.initialPropellantMassKg)).toFixed(4))
      : 0;

  const currentTotalMassDeltaKg =
    topo.hasPropellantTank && topo.initialPropellantMassKg > 0
      ? -Number(Math.max(0, topo.initialPropellantMassKg - state.propellantRemainingKg).toFixed(6))
      : 0;

  // 4. Effective output scales & structural load margin
  const thermalDerateScale = computeThermalDerateScale(state.windingTempC, state.thermalTrip);
  const effectiveTorqueScale = state.brownout || state.thermalTrip ? 0 : thermalDerateScale;
  const effectiveThrustScale =
    state.brownout || state.flameout || state.thermalTrip ? 0 : thermalDerateScale;

  const structuralLoadPct =
    topo.frameYieldForceN > 0
      ? Number(((peakForceN / topo.frameYieldForceN) * 100).toFixed(1))
      : 0;
  const structuralOverload = structuralLoadPct >= 100;

  const remainingEnergyWh = isOnboard
    ? Number(((topo.nominalEnergyWh * state.batterySocPct) / 100).toFixed(2))
    : 0;

  const { faultCode, faultBadgeLabel, bannerText } = resolveFaultAndBanner({
    powerSourceMode: topo.powerSourceMode,
    batterySocPct: state.batterySocPct,
    brownout: state.brownout,
    flameout: state.flameout,
    windingTempC: state.windingTempC,
    thermalTrip: state.thermalTrip,
    structuralOverload,
    structuralLoadPct,
  });

  const snapshot: EnergyStepSnapshot = {
    elapsedTimeS: state.elapsedTimeS,
    powerSourceMode: topo.powerSourceMode,

    batterySocPct: Number(state.batterySocPct.toFixed(2)),
    remainingEnergyWh,
    busVoltageV: Number(busVoltageV.toFixed(2)),
    voltageSagV: Number(voltageSagV.toFixed(3)),
    busCurrentA: Number(rawBusCurrentA.toFixed(2)),
    electricalPowerW: Number(electricalPowerW.toFixed(1)),
    brownout: state.brownout,

    hasPropellantTank: topo.hasPropellantTank,
    propellantRemainingKg: Number(state.propellantRemainingKg.toFixed(4)),
    propellantFraction,
    currentTotalMassDeltaKg,
    massFlowRateKgS: Number(massFlowRateKgS.toFixed(5)),
    flameout: state.flameout,

    windingTempC: Number(state.windingTempC.toFixed(1)),
    thermalDerateScale,
    thermalTrip: state.thermalTrip,

    effectiveThrustScale,
    effectiveTorqueScale,

    structuralLoadPct,
    peakForceN: Number(peakForceN.toFixed(2)),
    frameYieldForceN: topo.frameYieldForceN,
    structuralOverload,

    faultCode,
    faultBadgeLabel,
    bannerText,
  };

  state.lastSnapshot = snapshot;
  return snapshot;
}

/**
 * 辅助桥接函数：从 MuJoCo 单步或采样帧的执行器力、关节速度、耦合推力与接触力估算 EnergyStepInput。
 * 区分整机总机械功率（累加全部电机）与单电机最热绕组电流（取单电机峰值，含堵转低速电流放大），
 * 确保常规 2–3s 巡航基准测试平稳温升不误动作，而真实堵转在数秒内升温过热。
 */
export function estimateEnergyStepInputFromPhysics(params: {
  readonly dtS: number;
  readonly actuatorForces?: readonly number[];
  readonly actuatorVelocities?: readonly number[];
  readonly actuatorUnits?: readonly string[];
  readonly coupledPumpThrustN?: number;
  readonly coupledAeroThrustN?: number;
  readonly peakContactForceN?: number;
}): EnergyStepInput {
  let mechPowerW = 0;
  let peakSingleMotorCurrentA = 0;
  let directThrustN = 0;
  let peakActuatorForceN = 0;

  const forces = params.actuatorForces ?? [];
  const vels = params.actuatorVelocities ?? [];
  const units = params.actuatorUnits ?? [];

  for (let i = 0; i < forces.length; i++) {
    const f = Math.abs(forces[i] ?? 0);
    const u = units[i] ?? "";
    if (u === "N") {
      directThrustN += Math.max(0, forces[i] ?? 0);
      peakActuatorForceN = Math.max(peakActuatorForceN, f);
      continue;
    }
    const v = Math.abs(vels[i] ?? 0);
    mechPowerW += f * v;

    const isLinear = u === "m" || u === "m/s";
    // When rotary joint is stalled near 0 rad/s under high torque, phase current approaches locked-rotor stall current
    const stallBoost = !isLinear && v < 0.8 && f > 9 ? 2.0 : 1.0;
    const singleCurrentA = isLinear ? (f / 14) * 1.1 : f * 1.05 * stallBoost;
    if (singleCurrentA > peakSingleMotorCurrentA) {
      peakSingleMotorCurrentA = singleCurrentA;
    }
    peakActuatorForceN = Math.max(peakActuatorForceN, isLinear ? f : f * 4.5);
  }

  const pumpThrustN = Math.max(0, params.coupledPumpThrustN ?? 0);
  const aeroThrustN = Math.max(0, params.coupledAeroThrustN ?? 0);

  // Coupled electric turbopump & rotor aerodynamic shaft power load
  mechPowerW += pumpThrustN * 5.2 + aeroThrustN * 3.8;
  const coupledMotorCurrentA = Math.max(pumpThrustN * 0.16, aeroThrustN * 0.18);
  const motorStallCurrentA = Math.max(peakSingleMotorCurrentA, coupledMotorCurrentA);
  const totalRocketThrustN = directThrustN + pumpThrustN;
  const peakContactOrJointForceN = Math.max(
    params.peakContactForceN ?? 0,
    peakActuatorForceN,
    totalRocketThrustN + aeroThrustN,
  );

  return {
    dtS: params.dtS,
    motorMechanicalPowerW: mechPowerW,
    motorStallCurrentA,
    totalPumpThrustN: totalRocketThrustN,
    peakContactOrJointForceN,
  };
}

export interface EnergyMujocoNumericRecord {
  readonly name: string;
  readonly data: readonly number[];
}

/**
 * 将 AssemblyEnergyTopology 编码为 MJCF `<custom><numeric .../></custom>` 记录（前缀 `gy_ep_`），
 * 使 WebWorker 内的 `createImportedPhysics(mj, model)` 无需额外外部上下文即可自包含还原能量与贮箱减重参数。
 */
export function encodeEnergyTopologyNumerics(
  topology: AssemblyEnergyTopology,
): readonly EnergyMujocoNumericRecord[] {
  const records: EnergyMujocoNumericRecord[] = [
    {
      name: "gy_ep_bus",
      data: [
        topology.powerSourceMode === "onboard_battery" ? 1 : 0,
        topology.nominalBusVoltageV,
        topology.cutoffBusVoltageV,
        topology.internalResistanceOhm,
        topology.maxContinuousCurrentA,
        topology.nominalCapacityMah,
        topology.nominalEnergyWh,
        topology.simBatteryCapacityJ,
        topology.windingResistanceOhm,
        topology.thermalResistanceKPerW,
        topology.thermalCapacitanceJPerK,
        topology.frameYieldForceN,
        topology.effectiveExhaustVelocityMS,
        topology.hasElectricPump ? 1 : 0,
        topology.heatsinkCount,
        topology.motorCount,
        topology.batteryCount,
      ],
    },
  ];

  for (const tank of topology.tankNodes) {
    records.push({
      name: `gy_ep_tank__${tank.sanitizedBodyName}`,
      data: [
        tank.wetMassKg,
        tank.dryMassKg,
        tank.propellantMassKg,
        tank.propellantShare,
        tank.isExplicitEnergyBlock ? 1 : 0,
      ],
    });
  }

  return records;
}

/**
 * 从已编译 MuJoCo 模型的 `<numeric>` 列表解码还原 `AssemblyEnergyTopology`；若模型不含 `gy_ep_bus` 则返回 `null`。
 */
export function decodeEnergyTopologyFromNumerics(
  entries: ReadonlyArray<{ readonly name: string; readonly data: ArrayLike<number> }>,
): AssemblyEnergyTopology | null {
  const busEntry = entries.find((e) => e.name === "gy_ep_bus");
  if (!busEntry || busEntry.data.length < 14) return null;

  const d = busEntry.data;
  const powerSourceMode: PowerSourceMode = Number(d[0] ?? 0) >= 0.5 ? "onboard_battery" : "bench_tether";
  const nominalBusVoltageV = Number(d[1] ?? BENCH_TETHER_VOLTAGE_V);
  const cutoffBusVoltageV = Number(d[2] ?? 18);
  const internalResistanceOhm = Number(d[3] ?? BENCH_TETHER_RESISTANCE_OHM);
  const maxContinuousCurrentA = Number(d[4] ?? 60);
  const nominalCapacityMah = Number(d[5] ?? 0);
  const nominalEnergyWh = Number(d[6] ?? 0);
  const simBatteryCapacityJ = Number(d[7] ?? 0);
  const windingResistanceOhm = Number(d[8] ?? BASE_WINDING_RESISTANCE_OHM);
  const thermalResistanceKPerW = Number(d[9] ?? 1 / BASE_THERMAL_CONDUCTANCE_W_PER_K);
  const thermalCapacitanceJPerK = Number(d[10] ?? BASE_THERMAL_CAPACITANCE_J_PER_K);
  const frameYieldForceN = Number(d[11] ?? 300);
  const effectiveExhaustVelocityMS = Number(
    d[12] ?? ENERGY_PROPELLANT_TANK_SPEC.effectiveExhaustVelocityMS,
  );
  const hasElectricPump = Number(d[13] ?? 0) >= 0.5;
  const heatsinkCount = Number(d[14] ?? 0);
  const motorCount = Number(d[15] ?? 0);
  const batteryCount = Number(d[16] ?? (powerSourceMode === "onboard_battery" ? 1 : 0));

  const tankNodes: PropellantTankNodeInfo[] = [];
  for (const entry of entries) {
    if (!entry.name.startsWith("gy_ep_tank__") || entry.data.length < 4) continue;
    const sanitizedBodyName = entry.name.slice("gy_ep_tank__".length);
    if (!sanitizedBodyName) continue;
    const td = entry.data;
    tankNodes.push({
      nodePath: sanitizedBodyName.replace(/^body_/, ""),
      sanitizedBodyName,
      label: sanitizedBodyName,
      isExplicitEnergyBlock: Number(td[4] ?? 0) >= 0.5,
      wetMassKg: Number(td[0] ?? 1),
      dryMassKg: Number(td[1] ?? 0.2),
      propellantMassKg: Number(td[2] ?? 0.8),
      propellantShare: Number(td[3] ?? 1),
    });
  }

  const initialPropellantMassKg = Number(
    tankNodes.reduce((acc, t) => acc + t.propellantMassKg, 0).toFixed(4),
  );
  const totalTankDryMassKg = Number(
    tankNodes.reduce((acc, t) => acc + t.dryMassKg, 0).toFixed(4),
  );

  const powerPromptText =
    powerSourceMode === "onboard_battery"
      ? `机载锂电供电已激活（${nominalBusVoltageV}V · ${nominalEnergyWh}Wh，内阻 ${internalResistanceOhm}Ω）`
      : "当前由 24V 外接稳压源供电；在自由拼装加装锂电包可开启机载有限电量与欠压断电仿真";

  return {
    powerSourceMode,
    batteries: [],
    batteryCount,
    nominalBusVoltageV,
    cutoffBusVoltageV,
    internalResistanceOhm,
    maxContinuousCurrentA,
    nominalCapacityMah,
    nominalEnergyWh,
    simBatteryCapacityJ,
    powerPromptText,

    hasPropellantTank: tankNodes.length > 0 && initialPropellantMassKg > 0,
    tankNodes,
    totalTankDryMassKg,
    initialPropellantMassKg,
    effectiveExhaustVelocityMS,

    heatsinkCount,
    explicitHeatsinkCount: heatsinkCount,
    motorCount,
    thrusterCount: tankNodes.length > 0 ? 1 : 0,
    hasElectricPump,
    maxTotalThrustN: 0,

    windingResistanceOhm,
    thermalResistanceKPerW,
    thermalCapacitanceJPerK,

    frameYieldForceN,
    estimatedInitialMassKg: Number((totalTankDryMassKg + initialPropellantMassKg).toFixed(4)),
  };
}
