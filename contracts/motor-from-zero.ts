import {
  inspectMechanicalAssembly,
  parseMechanicalAssembly,
  type MechanicalAssembly,
  type MechanicalFrame,
  type MechanicalPart,
} from "./mechanical-assembly";
import type { FromZeroLabStep } from "./physics-explainer";
import {
  primitiveBoundingBoxMm,
  type AxisDir,
  type PrimitivePartSpec,
} from "./primitive-parts";
import type { SandboxBlockDefinition } from "./sandbox-challenges";
import {
  buildPrimitivePartPackage,
  packageKey,
  parseDevicePackage,
  type DevicePackage,
  type DeviceParameterEntry,
} from "./twin-device";
import {
  emptyWorkspace,
  installPackage,
  parseWorkspace,
  type TwinWorkspace,
} from "./twin-simulation";

const Q_ID: [number, number, number, number] = [1, 0, 0, 0];

/**
 * MuJoCo 离散步长 (dt = 0.002s) 稳定关节角速度缩放比：
 * 将真实 ~7000 RPM (~730 rad/s) 高速无刷电枢映射为 ~18–28 rad/s 物理刚体关节角速度，
 * 同时在分析结果中完整保留真实电磁转速 (RPM) 与机电输出功率 (W)。
 */
export const MUJOCO_MOTOR_OMEGA_SCALE = 1 / 28.5;

export type MotorAtomRole =
  | "stator"
  | "windings"
  | "pm_rotor"
  | "bearing"
  | "hall"
  | "esc";

export type MotorCommutationMode = "none" | "esc_sensorless" | "hall_foc";

export const MOTOR_ATOM_BLOCK_IDS = [
  "motor_atom_stator",
  "motor_atom_windings",
  "motor_atom_rotor_pm",
  "motor_atom_bearing",
  "motor_atom_hall",
  "motor_atom_esc",
] as const;

export type MotorAtomBlockId = (typeof MOTOR_ATOM_BLOCK_IDS)[number];

const MOTOR_ATOM_ID_SET: ReadonlySet<string> = new Set<string>(MOTOR_ATOM_BLOCK_IDS);

export function isMotorAtomBlockId(blockId: string): blockId is MotorAtomBlockId {
  return MOTOR_ATOM_ID_SET.has(blockId);
}

/**
 * 6 件「从 0 造电机」原子级电磁与机械积木定义。
 * 几何尺寸严格同轴匹配（定子外径 Ø36 / 内膛 Ø22，紫铜绕组 Ø31 / Ø21，N42SH 永磁转子 Ø19，1.0 mm 物理气隙），
 * 装配后质心 X=0, Y=0 零偏心，封装后可直接驱动火箭涡轮泵叶轮、共轴直升机旋翼桨叶与四驱车轮。
 */
export const SANDBOX_MOTOR_ATOM_BLOCKS: readonly SandboxBlockDefinition[] = [
  {
    id: "motor_atom_stator",
    category: "frame",
    name: "硅钢片定子铁芯",
    subtitle: "12槽 0.35mm 无取向硅钢叠片导磁定子（闭合高磁导率主磁路，降低涡流铁损）",
    spec: {
      shape: "tube",
      outerRadiusMm: 18,
      innerRadiusMm: 11,
      lengthMm: 18,
      axis: "z",
      finish: "steel",
    },
    defaultJoint: { type: "fixed" },
    extraOutputs: [
      { id: "bearing_seat", positionMm: [0, 0, 9], quatWxyz: Q_ID },
      { id: "winding_slot", positionMm: [0, 0, -7.5], quatWxyz: Q_ID },
      { id: "rotor_bore", positionMm: [0, 0, -8], quatWxyz: Q_ID },
      { id: "hall_slot", positionMm: [0, 0, -13], quatWxyz: Q_ID },
      { id: "esc_pad", positionMm: [0, 0, -18], quatWxyz: Q_ID },
    ],
    roleHint: "frame",
    behavior: { kind: "moving_table", massKg: 0.042 },
  },
  {
    id: "motor_atom_windings",
    category: "actuator",
    name: "三相紫铜集中绕组",
    subtitle: "高槽满率 H 级漆包紫铜三相线圈（通入电枢电流 I，在气隙磁场中受洛伦兹力 F = B·I·L）",
    spec: {
      shape: "tube",
      outerRadiusMm: 15.5,
      innerRadiusMm: 10.5,
      lengthMm: 15,
      axis: "z",
      finish: "brass",
    },
    defaultJoint: { type: "fixed" },
    attachMode: "center",
    roleHint: "motor",
    behavior: { kind: "moving_table", massKg: 0.032 },
  },
  {
    id: "motor_atom_rotor_pm",
    category: "motion",
    name: "N42SH 永磁转子与主轴",
    subtitle: "7极对钕铁硼磁钢转子轴（建立气隙主磁通 Φ_m，自带 shaft_tip 动力输出端）",
    spec: {
      shape: "cylinder",
      radiusMm: 9.5,
      lengthMm: 28,
      axis: "z",
      finish: "spindle_red",
    },
    defaultJoint: {
      type: "hinge",
      axis: [0, 0, 1],
      unit: "deg",
      range: [-36000, 36000],
    },
    defaultJointMode: "velocity",
    extraOutputs: [
      { id: "shaft_tip", positionMm: [0, 0, 16], quatWxyz: Q_ID },
    ],
    roleHint: "motor",
    behavior: { kind: "moving_table", massKg: 0.035 },
  },
  {
    id: "motor_atom_bearing",
    category: "frame",
    name: "高速深沟球轴承端盖",
    subtitle: "精密铝合金端盖与滚珠轴承（约束径向偏心防扫膛，大幅降低高速旋转摩擦损耗）",
    spec: {
      shape: "bearing_pillow",
      widthMm: 34,
      depthMm: 34,
      heightMm: 7,
      boreDiameterMm: 10,
      axis: "z",
      finish: "aluminum",
    },
    defaultJoint: { type: "fixed" },
    extraOutputs: [
      { id: "rotor_journal", positionMm: [0, 0, -4.5], quatWxyz: Q_ID },
    ],
    roleHint: "frame",
    behavior: { kind: "moving_table", massKg: 0.022 },
  },
  {
    id: "motor_atom_hall",
    category: "sensor",
    name: "三相霍尔位置传感器",
    subtitle: "120° 电角度磁敏霍尔阵列（实时侦测永磁转子极位 θ_e，实现零速满转矩闭环换相）",
    spec: {
      shape: "box",
      widthMm: 16,
      depthMm: 12,
      heightMm: 4,
      finish: "sensor_amber",
    },
    defaultJoint: { type: "fixed" },
    roleHint: "sensor",
    behavior: { kind: "moving_table", massKg: 0.02 },
  },
  {
    id: "motor_atom_esc",
    category: "actuator",
    name: "FOC 电子换相驱动板",
    subtitle: "三相全桥 MOSFET 磁场定向控制板（维持定子合成电流矢量超前转子磁链 90° 电角度连续旋转）",
    spec: {
      shape: "plate",
      widthMm: 34,
      depthMm: 34,
      thicknessMm: 5,
      cornerRadiusMm: 6,
      holeDiameterMm: 3,
      holeInsetMm: 5,
      finish: "anodized_black",
    },
    defaultJoint: { type: "fixed" },
    roleHint: "drive",
    behavior: { kind: "moving_table", massKg: 0.02 },
  },
];

export interface DeriveEmergentMotorOptions {
  readonly busVoltageV?: number;
}

export interface EmergentMotorAnalysis {
  readonly hasStator: boolean;
  readonly hasWindings: boolean;
  readonly hasPmRotor: boolean;
  readonly hasBearing: boolean;
  readonly hasHall: boolean;
  readonly hasEsc: boolean;
  readonly hasCommutation: boolean;
  readonly commutationMode: MotorCommutationMode;
  readonly commutated: boolean;
  readonly operational: boolean;
  readonly busVoltageV: number;
  readonly polePairs: number;
  readonly slotCount: number;
  readonly airgapMm: number;
  readonly airgapFluxDensityT: number;
  readonly magneticFluxWb: number;
  readonly ktNmPerA: number;
  readonly keVsPerRad: number;
  readonly phaseResistanceOhm: number;
  readonly frictionLossFactor: number;
  readonly peakCurrentA: number;
  readonly ratedCurrentA: number;
  readonly stallTorqueNm: number;
  readonly ratedTorqueNm: number;
  readonly noLoadOmegaRadS: number;
  readonly ratedOmegaRadS: number;
  readonly electricalNoLoadRpm: number;
  readonly electricalRatedRpm: number;
  readonly ratedPowerW: number;
  readonly efficiency: number;
  readonly rotorNodePath: string | null;
  readonly rotorJointAxis: readonly [number, number, number] | null;
  readonly atomCount: number;
  readonly partPathsByRole: Readonly<Record<MotorAtomRole, readonly string[]>>;
  readonly reason: string;
  readonly warnings: readonly string[];
  readonly equationSummary: string;
}

export interface ResolvedNodeEmergentMotor {
  readonly nodeId: string;
  readonly nodeLabel: string;
  readonly sourceKind: "encapsulated_package" | "assembly_cluster";
  readonly operational: boolean;
  readonly commutated: boolean;
  readonly rotorNodePath: string | null;
  readonly relativeRotorPath: string | null;
  readonly jointAxis: readonly [number, number, number];
  readonly ratedOmegaRadS: number;
  readonly noLoadOmegaRadS: number;
  readonly ratedTorqueNm: number;
  readonly stallTorqueNm: number;
  readonly ratedPowerW: number;
  readonly efficiency: number;
  readonly mujocoActuator: {
    readonly ctrlRangeRadS: readonly [number, number];
    readonly forceRangeNm: readonly [number, number];
    readonly kv: number;
    readonly damping: number;
    readonly armature: number;
  };
  readonly analysis: EmergentMotorAnalysis;
}

/**
 * 识别单个节点/设备包对应的电机原子功能角色（定子铁芯 / 紫铜绕组 / 永磁转子 / 轴承端盖 / 霍尔传感 / FOC 电调）。
 * 严格排除普通结构件（如承力环、贮箱、铝板、限位开关、整机预制电机），确保不产生误判。
 */
export function classifyMotorAtomRole(
  nodeId: string,
  nodeLabel?: string,
  pkg?: DevicePackage,
): MotorAtomRole | null {
  const idLow = nodeId.toLowerCase();
  if (idLow.includes("motor_atom_stator")) return "stator";
  if (idLow.includes("motor_atom_windings")) return "windings";
  if (idLow.includes("motor_atom_rotor_pm")) return "pm_rotor";
  if (idLow.includes("motor_atom_bearing")) return "bearing";
  if (idLow.includes("motor_atom_hall")) return "hall";
  if (idLow.includes("motor_atom_esc")) return "esc";

  if (pkg?.motorPhysics?.kind === "stator") return "stator";
  if (pkg?.motorPhysics?.kind === "rotor") return "pm_rotor";
  if (pkg?.motorPhysics?.kind === "bearing") return "bearing";

  const text = `${nodeId} ${nodeLabel ?? ""} ${pkg?.model ?? ""} ${pkg?.source.title ?? ""}`.toLowerCase();

  // Exclude monolithic prebuilt motors so they are not mistaken for single atomic parts
  if (
    (idLow.startsWith("bldc_motor") ||
      idLow.startsWith("hub_motor_y") ||
      idLow.startsWith("servo_motor") ||
      idLow.startsWith("gimbal_servo")) &&
    pkg?.primitive?.shape === "servo_motor_body"
  ) {
    return null;
  }

  if (/绕组|漆包|铜线圈|集中绕组|winding|copper_coil/i.test(text)) {
    return "windings";
  }
  if (/永磁转子|磁钢转子|钕铁硼|汝铁硼|n42sh|n45sh|n52|pm_rotor|rotor_pm|转子磁钢|转子与主轴/i.test(text)) {
    return "pm_rotor";
  }
  if (
    /定子铁芯|硅钢|叠片|stator_core|motor_stator/i.test(text) ||
    (/定子|stator/i.test(text) && !/机壳|套筒|外壳|housing|shell/i.test(text))
  ) {
    return "stator";
  }
  if (/霍尔|码盘|读数头|旋变|转子位置传感|hall_sensor|motor_hall|\bhall\b/i.test(text)) {
    return "hall";
  }
  if (/电子换相|换相驱动|无刷电调|电调|\bfoc\b|\besc\b|逆变驱动/i.test(text)) {
    return "esc";
  }
  if (
    /轴承|端盖支座|角接触球|深沟球|bearing/i.test(text) ||
    pkg?.primitive?.shape === "bearing_pillow"
  ) {
    return "bearing";
  }

  return null;
}

interface InspectedMotorLeaf {
  readonly path: string;
  readonly id: string;
  readonly label: string;
  readonly role: MotorAtomRole;
  readonly pkg?: DevicePackage;
  readonly part?: MechanicalPart;
}

function collectMotorAtomLeaves(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
): {
  leaves: InspectedMotorLeaf[];
  structuralIssues: string[];
} {
  const structuralIssues = assembly.nodes.length > 0 ? inspectMechanicalAssembly(ws, assembly) : [];
  const catalog = new Map<string, DevicePackage>(ws.packages.map((p) => [packageKey(p), p]));
  const leaves: InspectedMotorLeaf[] = [];
  const activePkgKeys = new Set<string>();

  function visitAssembly(def: MechanicalAssembly, prefix: string, depth: number) {
    if (depth > 16) return;
    for (const node of def.nodes) {
      const path = prefix ? `${prefix}/${node.id}` : node.id;
      const pkg = catalog.get(node.packageKey);

      if (pkg?.mechanics?.kind === "assembly") {
        if (!activePkgKeys.has(node.packageKey)) {
          activePkgKeys.add(node.packageKey);
          visitAssembly(pkg.mechanics.assembly, path, depth + 1);
          activePkgKeys.delete(node.packageKey);
        }
        continue;
      }

      if (pkg?.composition?.kind === "assembly") {
        for (const subPart of pkg.composition.parts) {
          const subPkg = catalog.get(subPart.packageKey);
          const subPath = `${path}/${subPart.id}`;
          const subRole = classifyMotorAtomRole(subPart.id, subPart.label, subPkg);
          if (subRole) {
            leaves.push({
              path: subPath,
              id: subPart.id,
              label: subPart.label,
              role: subRole,
              pkg: subPkg,
              part: subPkg?.mechanics?.kind === "part" ? subPkg.mechanics : undefined,
            });
          }
        }
      }

      const role = classifyMotorAtomRole(node.id, node.label, pkg);
      if (role) {
        leaves.push({
          path,
          id: node.id,
          label: node.label ?? pkg?.model ?? node.id,
          role,
          pkg,
          part: pkg?.mechanics?.kind === "part" ? pkg.mechanics : undefined,
        });
      }
    }
  }

  visitAssembly(assembly, "", 0);
  return { leaves, structuralIssues };
}

function extractStatorDimsMm(leaves: readonly InspectedMotorLeaf[]): {
  outerRadiusMm: number;
  innerRadiusMm: number;
  stackLengthMm: number;
} {
  const first = leaves[0]?.pkg?.primitive;
  if (first?.shape === "tube") {
    return {
      outerRadiusMm: first.outerRadiusMm,
      innerRadiusMm: first.innerRadiusMm,
      stackLengthMm: first.lengthMm,
    };
  }
  if (first) {
    const [dx, dy, dz] = primitiveBoundingBoxMm(first);
    const radial = Math.max(dx, dy) / 2;
    return {
      outerRadiusMm: radial,
      innerRadiusMm: radial * 0.6,
      stackLengthMm: Math.min(dx, dy, dz),
    };
  }
  return { outerRadiusMm: 18, innerRadiusMm: 11, stackLengthMm: 18 };
}

function extractWindingDimsMm(leaves: readonly InspectedMotorLeaf[]): {
  copperAnnulusAreaMm2: number;
  innerRadiusMm: number;
  meanRadiusMm: number;
  coilLengthMm: number;
} {
  let totalAreaMm2 = 0;
  let innerRadiusMm = 10.5;
  let meanRadiusMm = 13.0;
  let coilLengthMm = 15;

  for (const item of leaves) {
    const spec = item.pkg?.primitive;
    if (spec?.shape === "tube") {
      totalAreaMm2 += Math.PI * (spec.outerRadiusMm ** 2 - spec.innerRadiusMm ** 2);
      innerRadiusMm = spec.innerRadiusMm;
      meanRadiusMm = 0.5 * (spec.outerRadiusMm + spec.innerRadiusMm);
      coilLengthMm = spec.lengthMm;
    } else if (spec?.shape === "cylinder") {
      // Support individual concentrated phase coils (e.g. 6x cylindrical coils in cutaway templates)
      totalAreaMm2 += Math.PI * spec.radiusMm ** 2 * 1.6;
      coilLengthMm = spec.lengthMm;
    } else if (spec) {
      const [dx, dy, dz] = primitiveBoundingBoxMm(spec);
      totalAreaMm2 += dx * dy * 0.45;
      coilLengthMm = dz;
    }
  }

  if (totalAreaMm2 <= 0) {
    totalAreaMm2 = Math.PI * (15.5 ** 2 - 10.5 ** 2);
  }
  return {
    copperAnnulusAreaMm2: Math.min(1800, Math.max(80, totalAreaMm2)),
    innerRadiusMm,
    meanRadiusMm,
    coilLengthMm,
  };
}

function extractRotorSpec(leaves: readonly InspectedMotorLeaf[]): {
  rotorPath: string | null;
  radiusMm: number;
  lengthMm: number;
  jointAxis: readonly [number, number, number] | null;
  isHinge: boolean;
} {
  // Prefer a rotor leaf that actually declares a hinge joint
  const picked =
    leaves.find((l) => l.part?.joint.type === "hinge") ?? leaves[0];
  if (!picked) {
    return {
      rotorPath: null,
      radiusMm: 9.5,
      lengthMm: 28,
      jointAxis: null,
      isHinge: false,
    };
  }
  const spec = picked.pkg?.primitive;
  let radiusMm = 9.5;
  let lengthMm = 28;
  if (spec?.shape === "cylinder") {
    radiusMm = spec.radiusMm;
    lengthMm = spec.lengthMm;
  } else if (spec?.shape === "tube") {
    radiusMm = spec.outerRadiusMm;
    lengthMm = spec.lengthMm;
  } else if (spec) {
    const [dx, dy, dz] = primitiveBoundingBoxMm(spec);
    radiusMm = Math.min(dx, dy) / 2;
    lengthMm = Math.max(dx, dy, dz);
  }
  const joint = picked.part?.joint;
  const isHinge = joint?.type === "hinge";
  const jointAxis: readonly [number, number, number] =
    joint && joint.type !== "fixed" ? joint.axis : [0, 0, 1];

  return {
    rotorPath: picked.path,
    radiusMm,
    lengthMm,
    jointAxis,
    isHinge,
  };
}

function computeEmergentPhysicsFromLeaves(
  leaves: readonly InspectedMotorLeaf[],
  options?: DeriveEmergentMotorOptions,
): EmergentMotorAnalysis {
  const busVoltageV = Math.max(1, Math.min(800, options?.busVoltageV ?? 24));

  const byRole: Record<MotorAtomRole, InspectedMotorLeaf[]> = {
    stator: [],
    windings: [],
    pm_rotor: [],
    bearing: [],
    hall: [],
    esc: [],
  };
  for (const leaf of leaves) {
    byRole[leaf.role].push(leaf);
  }

  const partPathsByRole: Record<MotorAtomRole, readonly string[]> = {
    stator: byRole.stator.map((l) => l.path),
    windings: byRole.windings.map((l) => l.path),
    pm_rotor: byRole.pm_rotor.map((l) => l.path),
    bearing: byRole.bearing.map((l) => l.path),
    hall: byRole.hall.map((l) => l.path),
    esc: byRole.esc.map((l) => l.path),
  };

  const hasStator = byRole.stator.length > 0;
  const hasWindings = byRole.windings.length > 0;
  const rotorInfo = extractRotorSpec(byRole.pm_rotor);
  const hasPmRotor = byRole.pm_rotor.length > 0 && rotorInfo.isHinge;
  const hasFixedRotorOnly = byRole.pm_rotor.length > 0 && !rotorInfo.isHinge;
  const hasBearing = byRole.bearing.length > 0;
  const hasHall = byRole.hall.length > 0;
  const hasEsc = byRole.esc.length > 0;
  const commutationMode: MotorCommutationMode =
    hasEsc && hasHall ? "hall_foc" : hasEsc ? "esc_sensorless" : "none";
  const hasCommutation = commutationMode !== "none";

  const warnings: string[] = [];
  const polePairs = byRole.pm_rotor.length > 0 ? 7 : 0;
  const slotCount = hasStator ? 12 : 0;

  const statorDims = extractStatorDimsMm(byRole.stator);
  const windingDims = extractWindingDimsMm(byRole.windings);

  const boreRadiusMm = hasWindings
    ? Math.min(statorDims.innerRadiusMm, windingDims.innerRadiusMm)
    : statorDims.innerRadiusMm;
  const airgapMm =
    hasStator && byRole.pm_rotor.length > 0
      ? Number(Math.max(0.4, boreRadiusMm - rotorInfo.radiusMm).toFixed(3))
      : 0;

  // Phase copper resistance R_loop derived from copper geometry (0 when windings absent)
  const turnsPerPhase = 112;
  const windingFactorKw = 0.933; // 12-slot 14-pole concentrated winding factor
  let phaseResistanceOhm = 0;
  if (hasWindings) {
    const slotFill = 0.56;
    const copperAreaMm2 = slotFill * windingDims.copperAnnulusAreaMm2;
    const wireAreaM2 = (copperAreaMm2 / (6 * turnsPerPhase)) * 1e-6;
    const endTurnMm = ((2 * Math.PI * windingDims.meanRadiusMm) / 12) * 1.25;
    const meanTurnLengthM = (2 * windingDims.coilLengthMm + 2 * endTurnMm) * 1e-3;
    const rhoCu75C = 2.09e-8;
    const singlePhaseR = (rhoCu75C * (turnsPerPhase * meanTurnLengthM)) / Math.max(1e-9, wireAreaM2);
    // Equivalent 3-phase inverter line-to-neutral conductive loop resistance
    phaseResistanceOhm = Number(Math.max(0.04, 0.72 * singlePhaseR + 0.012).toFixed(4));
  }

  // Friction loss factor depends on deep-groove ball bearing support
  const frictionLossFactor = hasBearing ? 0.043 : 0.32;
  if (!hasBearing && leaves.length > 0) {
    warnings.push(
      "缺少高速深沟球轴承端盖：单边磁拉力引起转子径向偏心与干摩擦扫膛风险，机械摩擦损耗增至 32%，转速与效率显著降额。",
    );
  }
  if (commutationMode === "esc_sensorless") {
    warnings.push(
      "未安装三相霍尔位置传感器：当前以无感反电动势观测换相运行，零速启动力矩与换相相位裕度略低于有感 FOC。",
    );
  }
  if (hasFixedRotorOnly) {
    warnings.push(
      "检测到永磁转子被设为 fixed 刚性固连而非旋转铰链 (hinge)，转轴机械自由度被锁死。",
    );
  }

  // Case 1: Missing stator OR windings OR rotatable PM rotor -> F = B * I * L = 0
  if (!hasStator || !hasWindings || !hasPmRotor) {
    let reason: string;
    let equationSummary: string;
    if (leaves.length === 0) {
      reason =
        "尚未装入电机电磁零件：气隙主磁通 Φ_m = 0 Wb 且电枢电流 I = 0 A，洛伦兹力 F = B·I·L = 0 N，输出转矩为 0。";
      equationSummary = "Φ_m = 0 , I = 0  ⇒  F = B·I·L = 0 N , τ = 0 N·m";
    } else if (!hasStator && !hasWindings) {
      reason =
        "缺少硅钢片定子铁芯与三相紫铜绕组：既无闭合导磁回路（Φ_m ≈ 0）又无载流电枢导体（I = 0），洛伦兹力 F = B·I·L = 0 N。";
      equationSummary = "Φ_m = 0 , I = 0  ⇒  F = B·I·L = 0 N , K_t = 0";
    } else if (!hasStator) {
      reason =
        "缺少硅钢片定子铁芯：开放空气磁路磁阻极高导致气隙主磁通溃散（Φ_m = 0 Wb，B ≈ 0 T），无法闭合磁路产生有效洛伦兹切向力 F = B·I·L = 0。";
      equationSummary = "μ_r = 1 (无硅钢导磁铁芯) ⇒ Φ_m ≈ 0  ⇒  F = B·I·L = 0 N";
    } else if (!hasWindings) {
      reason =
        "缺少三相紫铜集中绕组：定子槽内无载流铜导体（电枢电流 I = 0 A），洛伦兹安培力 F = B·I·L = 0 N，电磁转矩恒为 0 N·m。";
      equationSummary = "I_phase = 0 (无紫铜绕组导体)  ⇒  F = B·I·L = 0 N , K_t = 0";
    } else if (hasFixedRotorOnly) {
      reason =
        "永磁转子关节被固死（非旋转副 hinge）：机械角速度 ω ≡ 0，无法向外输出旋转机械功。";
      equationSummary = "DOF_rotor = 0  ⇒  ω = 0 rad/s , P_out = 0 W";
    } else {
      reason =
        "缺少 N42SH 永磁转子与主轴：气隙励磁主磁通 Φ_m = 0 Wb（磁感应强度 B = 0 T），洛伦兹力 F = B·I·L = 0 N，且无动力输出转轴。";
      equationSummary = "Φ_m = 0 (无永磁转子励磁)  ⇒  F = B·I·L = 0 N , K_t = 0";
    }

    return {
      hasStator,
      hasWindings,
      hasPmRotor,
      hasBearing,
      hasHall,
      hasEsc,
      hasCommutation,
      commutationMode,
      commutated: false,
      operational: false,
      busVoltageV,
      polePairs,
      slotCount,
      airgapMm,
      airgapFluxDensityT: 0,
      magneticFluxWb: 0,
      ktNmPerA: 0,
      keVsPerRad: 0,
      phaseResistanceOhm,
      frictionLossFactor,
      peakCurrentA: 0,
      ratedCurrentA: 0,
      stallTorqueNm: 0,
      ratedTorqueNm: 0,
      noLoadOmegaRadS: 0,
      ratedOmegaRadS: 0,
      electricalNoLoadRpm: 0,
      electricalRatedRpm: 0,
      ratedPowerW: 0,
      efficiency: 0,
      rotorNodePath: rotorInfo.rotorPath,
      rotorJointAxis: rotorInfo.jointAxis,
      atomCount: leaves.length,
      partPathsByRole,
      reason,
      warnings,
      equationSummary,
    };
  }

  // Electromagnetic coupling present (stator + windings + rotatable PM rotor)
  const activeLengthM =
    Math.min(
      statorDims.stackLengthMm,
      rotorInfo.lengthMm,
      windingDims.coilLengthMm * 1.25,
    ) * 1e-3;
  const rotorRadiusM = rotorInfo.radiusMm * 1e-3;
  const brN42shT = 1.28;
  const magnetThicknessMm = Math.max(2.0, 0.34 * rotorInfo.radiusMm);
  const recoilMu = 1.05;
  const carterFactor = 1.12;
  const bgPeakT =
    brN42shT *
    (magnetThicknessMm / (magnetThicknessMm + recoilMu * carterFactor * airgapMm));
  const airgapFluxDensityT = Number((0.9 * bgPeakT).toFixed(4));
  const magneticFluxWb = Number(
    ((airgapFluxDensityT * (2 * rotorRadiusM * activeLengthM)) / polePairs).toFixed(7),
  );

  // K_t = K_e in SI (N·m/A === V·s/rad) from Lorentz / Faraday law on 3-phase concentrated winding
  const ktRaw =
    2 *
    windingFactorKw *
    turnsPerPhase *
    airgapFluxDensityT *
    rotorRadiusM *
    activeLengthM;
  const ktNmPerA = Number(ktRaw.toFixed(5));
  const keVsPerRad = ktNmPerA;

  // Case 2: Stator + Windings + PM Rotor present, but missing electronic commutation (no ESC)
  if (!hasCommutation) {
    const reason = hasHall
      ? "已安装霍尔位置传感器但缺少 FOC 电子换相驱动板（无三相逆变功率桥）：无法按转子电角度切换三相电流，定转子磁场对齐后锁死在单相磁平衡角（ω = 0）！"
      : "缺少霍尔位置传感器与 FOC 电子换相驱动板：定子磁场无法超前永磁转子维持 90° 电角度正交矢量换相，转子吸附锁死于单相齿槽平衡角（ω = 0）！";
    return {
      hasStator,
      hasWindings,
      hasPmRotor,
      hasBearing,
      hasHall,
      hasEsc,
      hasCommutation: false,
      commutationMode: "none",
      commutated: false,
      operational: false,
      busVoltageV,
      polePairs,
      slotCount,
      airgapMm,
      airgapFluxDensityT,
      magneticFluxWb,
      ktNmPerA,
      keVsPerRad,
      phaseResistanceOhm,
      frictionLossFactor,
      peakCurrentA: 0,
      ratedCurrentA: 0,
      stallTorqueNm: 0,
      ratedTorqueNm: 0,
      noLoadOmegaRadS: 0,
      ratedOmegaRadS: 0,
      electricalNoLoadRpm: 0,
      electricalRatedRpm: 0,
      ratedPowerW: 0,
      efficiency: 0,
      rotorNodePath: rotorInfo.rotorPath,
      rotorJointAxis: rotorInfo.jointAxis,
      atomCount: leaves.length,
      partPathsByRole,
      reason,
      warnings,
      equationSummary: `K_t = ${ktNmPerA.toFixed(4)} N·m/A > 0 , 但无 90° 电角度换相 ⇒ τ_avg = 0 , ω_rated = 0 rad/s (磁平衡锁死)`,
    };
  }

  // Case 3: Operational commutated brushless PMSM motor!
  const commFactor = commutationMode === "hall_foc" ? 1.0 : 0.94;
  const mechEfficiency = 1 - frictionLossFactor;
  const shortCircuitCurrentA = busVoltageV / Math.max(0.05, phaseResistanceOhm);
  const escCurrentLimitA = commutationMode === "hall_foc" ? 28 : 23.5;
  const peakCurrentA = Number(Math.min(shortCircuitCurrentA, escCurrentLimitA).toFixed(2));
  const ratedCurrentA = Number(
    Math.min(peakCurrentA * 0.33, (busVoltageV * 0.085) / Math.max(0.05, phaseResistanceOhm)).toFixed(2),
  );

  const stallTorqueNm = Number(
    (ktNmPerA * peakCurrentA * commFactor * mechEfficiency).toFixed(4),
  );
  const ratedTorqueNm = Number(
    (ktNmPerA * ratedCurrentA * commFactor * mechEfficiency).toFixed(4),
  );

  const trueNoLoadOmegaRadS =
    ((busVoltageV * commFactor) / Math.max(1e-5, keVsPerRad)) * mechEfficiency;
  const ratedBackEmfV = Math.max(
    0.25 * busVoltageV,
    busVoltageV - ratedCurrentA * phaseResistanceOhm,
  );
  const trueRatedOmegaRadS =
    ((ratedBackEmfV * commFactor) / Math.max(1e-5, keVsPerRad)) * mechEfficiency;

  const electricalNoLoadRpm = Math.round((trueNoLoadOmegaRadS * 60) / (2 * Math.PI));
  const electricalRatedRpm = Math.round((trueRatedOmegaRadS * 60) / (2 * Math.PI));

  // Scale cleanly for MuJoCo discrete-time rigid-body stability (~18-28 rad/s at 24V nominal)
  const noLoadOmegaRadS = Number(
    Math.min(42, trueNoLoadOmegaRadS * MUJOCO_MOTOR_OMEGA_SCALE).toFixed(2),
  );
  const ratedOmegaRadS = Number(
    Math.min(38, trueRatedOmegaRadS * MUJOCO_MOTOR_OMEGA_SCALE * 0.965).toFixed(2),
  );

  const ratedPowerW = Number((ratedTorqueNm * trueRatedOmegaRadS).toFixed(1));
  const copperEfficiency = ratedBackEmfV / busVoltageV;
  const efficiency = Number(
    Math.min(0.95, Math.max(0.1, copperEfficiency * commFactor * mechEfficiency)).toFixed(3),
  );

  const reason = !hasBearing
    ? `无刷电机已闭环换相起转，但缺少高速深沟球轴承支撑，径向磁拉偏心与干摩擦损耗使效率降至 ${(efficiency * 100).toFixed(0)}%（额定转速降额至 ${ratedOmegaRadS} rad/s）。`
    : commutationMode === "esc_sensorless"
      ? `定子+紫铜绕组+N42SH转子+轴承已就绪，经 ESC 无感反电动势换相连续旋转（额定 ${ratedOmegaRadS} rad/s / ${electricalRatedRpm} RPM，加装霍尔传感器可进一步提升低速转矩与效率）。`
      : `硅钢定子、三相紫铜绕组、7极对 N42SH 永磁转子、精密球轴承与霍尔+FOC 闭环换相齐备：定子电流矢量超前转子磁链 90° 电角度，输出额定 ${ratedTorqueNm.toFixed(3)} N·m / ${ratedOmegaRadS} rad/s (${electricalRatedRpm} RPM, η=${(efficiency * 100).toFixed(0)}%)。`;

  const equationSummary = `F = B·I·L ⇒ K_t = ${ktNmPerA.toFixed(4)} N·m/A , τ_rated = ${ratedTorqueNm.toFixed(3)} N·m , ω_rated = ${ratedOmegaRadS} rad/s (${electricalRatedRpm} RPM) , η = ${(efficiency * 100).toFixed(0)}%`;

  return {
    hasStator,
    hasWindings,
    hasPmRotor,
    hasBearing,
    hasHall,
    hasEsc,
    hasCommutation: true,
    commutationMode,
    commutated: true,
    operational: ratedOmegaRadS > 0 && ratedTorqueNm > 0,
    busVoltageV,
    polePairs,
    slotCount,
    airgapMm,
    airgapFluxDensityT,
    magneticFluxWb,
    ktNmPerA,
    keVsPerRad,
    phaseResistanceOhm,
    frictionLossFactor,
    peakCurrentA,
    ratedCurrentA,
    stallTorqueNm,
    ratedTorqueNm,
    noLoadOmegaRadS,
    ratedOmegaRadS,
    electricalNoLoadRpm,
    electricalRatedRpm,
    ratedPowerW,
    efficiency,
    rotorNodePath: rotorInfo.rotorPath,
    rotorJointAxis: rotorInfo.jointAxis,
    atomCount: leaves.length,
    partPathsByRole,
    reason,
    warnings,
    equationSummary,
  };
}

/**
 * 推导当前机械装配（含顶层原子节点及递归展开的封装 `DevicePackage` 子总成）的涌现无刷电机物理特性。
 */
export function deriveEmergentMotorPhysics(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  options?: DeriveEmergentMotorOptions,
): EmergentMotorAnalysis {
  const { leaves } = collectMotorAtomLeaves(ws, assembly);
  return computeEmergentPhysicsFromLeaves(leaves, options);
}

function buildMujocoActuatorFromAnalysis(
  analysis: EmergentMotorAnalysis,
): ResolvedNodeEmergentMotor["mujocoActuator"] {
  if (!analysis.operational) {
    // Uncommutated motor with magnetic field & coils exhibits magnetic cogging/holding resistance; missing parts spin freely with 0 drive force
    const coggingDamping =
      analysis.hasStator && analysis.hasWindings && analysis.hasPmRotor ? 3.8 : 0.06;
    return {
      ctrlRangeRadS: [0, 0],
      forceRangeNm: [0, 0],
      kv: 0,
      damping: coggingDamping,
      armature: 0.004,
    };
  }

  const maxCtrl = Number(Math.max(12, analysis.noLoadOmegaRadS).toFixed(2));
  // Scale MuJoCo discrete velocity-servo force authority proportionally to emergent stall torque
  // (nominal 0.81 N·m stall -> 18.0 N·m MuJoCo velocity-servo clamp, matching/exceeding prebuilt bldc_motor's 16 N·m)
  const scaledForce = Number(
    Math.min(32, Math.max(4, analysis.stallTorqueNm * 22.2)).toFixed(2),
  );
  const kv = analysis.hasBearing ? 2.85 : 1.95;
  const damping = analysis.hasBearing ? 0.05 : 0.28;

  return {
    ctrlRangeRadS: [-maxCtrl, maxCtrl],
    forceRangeNm: [-scaledForce, scaledForce],
    kv,
    damping,
    armature: 0.004,
  };
}

function findLocalMotorClusterNodes(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  seedNodeId: string,
): MechanicalAssembly["nodes"] {
  const catalog = new Map<string, DevicePackage>(ws.packages.map((p) => [packageKey(p), p]));
  const byId = new Map(assembly.nodes.map((n) => [n.id, n]));
  const seed = byId.get(seedNodeId);
  if (!seed) return [];

  const isAtom = (n: MechanicalAssembly["nodes"][number]): boolean =>
    classifyMotorAtomRole(n.id, n.label, catalog.get(n.packageKey)) !== null;

  if (!isAtom(seed)) return [];

  // Climb up through contiguous motor-atom ancestors to find the local motor cluster root (e.g. stator)
  let clusterRoot = seed;
  let ptr = seed.parent?.node ? byId.get(seed.parent.node) : undefined;
  const visitedUp = new Set<string>([seed.id]);
  while (ptr && !visitedUp.has(ptr.id) && isAtom(ptr)) {
    visitedUp.add(ptr.id);
    clusterRoot = ptr;
    ptr = ptr.parent?.node ? byId.get(ptr.parent.node) : undefined;
  }

  // Collect all contiguous motor-atom descendants under clusterRoot (stopping before non-motor loads like impeller/blade/wheel)
  const cluster: MechanicalAssembly["nodes"][number][] = [clusterRoot];
  const queue = [clusterRoot.id];
  const seen = new Set<string>([clusterRoot.id]);
  for (let i = 0; i < queue.length; i++) {
    const curId = queue[i]!;
    for (const candidate of assembly.nodes) {
      if (candidate.parent?.node === curId && !seen.has(candidate.id) && isAtom(candidate)) {
        seen.add(candidate.id);
        cluster.push(candidate);
        queue.push(candidate.id);
      }
    }
  }
  return cluster;
}

/**
 * 解析装配树中某个节点是否为「用户从 0 封装的无刷电机设备包」或「嫁接在当前装配中的原子电机簇」。
 * 供 `mujoco-compiler.ts` 与 `physics-explainer.ts` 在驱动火箭涡轮泵叶轮、共轴旋翼桨叶、四驱车轮时，
 * 像识别预制 `bldc_motor` / `hub_motor_y` 一样（且按真实涌现转矩/转速/换相状态）无缝接入动力学计算。
 */
export function resolveNodeEmergentMotor(
  ws: TwinWorkspace,
  pkg: DevicePackage | undefined,
  nodeId: string,
  nodeLabel?: string,
  hostAssembly?: MechanicalAssembly,
): ResolvedNodeEmergentMotor | null {
  // 1. Encapsulated DevicePackage (`mechanics.kind === "assembly"`)
  if (pkg?.mechanics?.kind === "assembly") {
    const analysis = deriveEmergentMotorPhysics(ws, pkg.mechanics.assembly);
    if (analysis.atomCount === 0) return null;

    const relativeRotorPath = analysis.rotorNodePath;
    const rotorNodePath = relativeRotorPath ? `${nodeId}/${relativeRotorPath}` : null;
    const jointAxis = analysis.rotorJointAxis ?? [0, 0, 1];

    return {
      nodeId,
      nodeLabel: nodeLabel?.trim() || pkg.model || nodeId,
      sourceKind: "encapsulated_package",
      operational: analysis.operational,
      commutated: analysis.commutated,
      rotorNodePath,
      relativeRotorPath,
      jointAxis,
      ratedOmegaRadS: analysis.ratedOmegaRadS,
      noLoadOmegaRadS: analysis.noLoadOmegaRadS,
      ratedTorqueNm: analysis.ratedTorqueNm,
      stallTorqueNm: analysis.stallTorqueNm,
      ratedPowerW: analysis.ratedPowerW,
      efficiency: analysis.efficiency,
      mujocoActuator: buildMujocoActuatorFromAnalysis(analysis),
      analysis,
    };
  }

  // 2. Direct / grafted atomic motor cluster in hostAssembly (or matching mechanism in ws.mechanisms)
  const role = classifyMotorAtomRole(nodeId, nodeLabel, pkg);
  if (!role) return null;

  const targetAssembly =
    hostAssembly ??
    ws.mechanisms?.find((m) => m.nodes.some((n) => n.id === nodeId));
  if (!targetAssembly) return null;

  const clusterNodes = findLocalMotorClusterNodes(ws, targetAssembly, nodeId);
  if (clusterNodes.length === 0) return null;

  const catalog = new Map<string, DevicePackage>(ws.packages.map((p) => [packageKey(p), p]));
  const leaves: InspectedMotorLeaf[] = [];
  for (const cn of clusterNodes) {
    const cPkg = catalog.get(cn.packageKey);
    const cRole = classifyMotorAtomRole(cn.id, cn.label, cPkg);
    if (!cRole) continue;
    leaves.push({
      path: cn.id,
      id: cn.id,
      label: cn.label ?? cPkg?.model ?? cn.id,
      role: cRole,
      pkg: cPkg,
      part: cPkg?.mechanics?.kind === "part" ? cPkg.mechanics : undefined,
    });
  }

  const analysis = computeEmergentPhysicsFromLeaves(leaves);
  const jointAxis = analysis.rotorJointAxis ?? [0, 0, 1];

  return {
    nodeId,
    nodeLabel: nodeLabel?.trim() || pkg?.model || nodeId,
    sourceKind: "assembly_cluster",
    operational: analysis.operational,
    commutated: analysis.commutated,
    rotorNodePath: analysis.rotorNodePath,
    relativeRotorPath: analysis.rotorNodePath,
    jointAxis,
    ratedOmegaRadS: analysis.ratedOmegaRadS,
    noLoadOmegaRadS: analysis.noLoadOmegaRadS,
    ratedTorqueNm: analysis.ratedTorqueNm,
    stallTorqueNm: analysis.stallTorqueNm,
    ratedPowerW: analysis.ratedPowerW,
    efficiency: analysis.efficiency,
    mujocoActuator: buildMujocoActuatorFromAnalysis(analysis),
    analysis,
  };
}

/**
 * 扫描整机装配中所有独立的「从 0 电机单元」（同时覆盖 `DevicePackage` 封装子总成与 `snapModuleOntoAssembly` 嫁接子树）。
 */
export function resolveAssemblyEmergentMotors(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  options?: DeriveEmergentMotorOptions,
): readonly ResolvedNodeEmergentMotor[] {
  const catalog = new Map<string, DevicePackage>(ws.packages.map((p) => [packageKey(p), p]));
  const results: ResolvedNodeEmergentMotor[] = [];
  const coveredAtomNodeIds = new Set<string>();

  for (const node of assembly.nodes) {
    const pkg = catalog.get(node.packageKey);
    if (pkg?.mechanics?.kind === "assembly") {
      const subAnalysis = deriveEmergentMotorPhysics(ws, pkg.mechanics.assembly, options);
      if (subAnalysis.atomCount > 0) {
        const relativeRotorPath = subAnalysis.rotorNodePath;
        results.push({
          nodeId: node.id,
          nodeLabel: node.label?.trim() || pkg.model || node.id,
          sourceKind: "encapsulated_package",
          operational: subAnalysis.operational,
          commutated: subAnalysis.commutated,
          rotorNodePath: relativeRotorPath ? `${node.id}/${relativeRotorPath}` : null,
          relativeRotorPath,
          jointAxis: subAnalysis.rotorJointAxis ?? [0, 0, 1],
          ratedOmegaRadS: subAnalysis.ratedOmegaRadS,
          noLoadOmegaRadS: subAnalysis.noLoadOmegaRadS,
          ratedTorqueNm: subAnalysis.ratedTorqueNm,
          stallTorqueNm: subAnalysis.stallTorqueNm,
          ratedPowerW: subAnalysis.ratedPowerW,
          efficiency: subAnalysis.efficiency,
          mujocoActuator: buildMujocoActuatorFromAnalysis(subAnalysis),
          analysis: subAnalysis,
        });
      }
      continue;
    }

    if (coveredAtomNodeIds.has(node.id)) continue;
    const role = classifyMotorAtomRole(node.id, node.label, pkg);
    if (!role) continue;

    const cluster = findLocalMotorClusterNodes(ws, assembly, node.id);
    for (const c of cluster) coveredAtomNodeIds.add(c.id);
    const rootAtom = cluster[0] ?? node;
    const leaves: InspectedMotorLeaf[] = [];
    for (const cn of cluster) {
      const cPkg = catalog.get(cn.packageKey);
      const cRole = classifyMotorAtomRole(cn.id, cn.label, cPkg);
      if (!cRole) continue;
      leaves.push({
        path: cn.id,
        id: cn.id,
        label: cn.label ?? cPkg?.model ?? cn.id,
        role: cRole,
        pkg: cPkg,
        part: cPkg?.mechanics?.kind === "part" ? cPkg.mechanics : undefined,
      });
    }

    const analysis = computeEmergentPhysicsFromLeaves(leaves, options);
    results.push({
      nodeId: rootAtom.id,
      nodeLabel: rootAtom.label?.trim() || catalog.get(rootAtom.packageKey)?.model || rootAtom.id,
      sourceKind: "assembly_cluster",
      operational: analysis.operational,
      commutated: analysis.commutated,
      rotorNodePath: analysis.rotorNodePath,
      relativeRotorPath: analysis.rotorNodePath,
      jointAxis: analysis.rotorJointAxis ?? [0, 0, 1],
      ratedOmegaRadS: analysis.ratedOmegaRadS,
      noLoadOmegaRadS: analysis.noLoadOmegaRadS,
      ratedTorqueNm: analysis.ratedTorqueNm,
      stallTorqueNm: analysis.stallTorqueNm,
      ratedPowerW: analysis.ratedPowerW,
      efficiency: analysis.efficiency,
      mujocoActuator: buildMujocoActuatorFromAnalysis(analysis),
      analysis,
    });
  }

  return results;
}

export const FROM_ZERO_MOTOR_LAB_DEF = {
  id: "lab-motor",
  title: "实验 0：从硅钢片与铜线手搓无刷电机（0 → 可复用动力源）",
  goalEquation: "F = B·I·L ⇒ τ = K_t I ,  E_bemf = K_e ω ,  θ_elec = p·θ_mech + 90°",
  summary:
    "从 0 件空白台起步，依次装入硅钢定子、深沟球轴承、三相紫铜绕组、N42SH 永磁转子与霍尔+FOC 换相板，封装为可驱动火箭涡轮泵、直升机旋翼与四驱车轮的无刷电机模块。",
  recommendedArena: "lab_floor" as const,
} as const;

export interface EvaluateFromZeroMotorLabOptions {
  readonly motorModuleSaved?: boolean;
  readonly busVoltageV?: number;
}

function workspaceHasEncapsulatedMotorPackage(ws: TwinWorkspace): boolean {
  return ws.packages.some((pkg) => {
    if (pkg.mechanics?.kind !== "assembly") return false;
    const sub = deriveEmergentMotorPhysics(ws, pkg.mechanics.assembly);
    return sub.operational;
  });
}

/**
 * 「从 0 造无刷电机」五步渐进式实验引导判定器：
 * 0 零件 -> 硅钢定子 + 轴承支撑 -> 紫铜三相绕组 -> N42SH 永磁转子轴 -> 霍尔 + FOC 电子换相 -> 封装为可复用无刷电机模块。
 */
export function evaluateFromZeroMotorLabSteps(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  options?: EvaluateFromZeroMotorLabOptions,
): readonly FromZeroLabStep[] {
  const analysis = deriveEmergentMotorPhysics(ws, assembly, {
    busVoltageV: options?.busVoltageV,
  });
  const encapsulated =
    Boolean(options?.motorModuleSaved) || workspaceHasEncapsulatedMotorPackage(ws);

  const step1Done = analysis.hasStator && analysis.hasBearing;
  const step1Block = !analysis.hasStator ? "motor_atom_stator" : "motor_atom_bearing";
  const step1Label = !analysis.hasStator ? "+放硅钢定子" : "+装轴承端盖";

  const step2Done = analysis.hasWindings;
  const step3Done = analysis.hasPmRotor;

  const step4Done = analysis.hasHall && analysis.hasEsc && analysis.operational;
  const step4Block = !analysis.hasHall ? "motor_atom_hall" : "motor_atom_esc";
  const step4Label = !analysis.hasHall ? "+装霍尔传感器" : "+装FOC驱动板";

  const readyToEncapsulate =
    step1Done && step2Done && step3Done && step4Done && analysis.operational;
  const step5Done = readyToEncapsulate && encapsulated;

  return [
    {
      id: "m1",
      title: "搭建「硅钢片定子铁芯 + 高速深沟球轴承」（0 → 导磁与同轴支承）",
      hint: !analysis.hasStator
        ? "先放置 12 槽 0.35mm 硅钢叠片定子作为高磁导率主磁路基座（无铁芯时气隙磁通溃散 Φ_m ≈ 0）。"
        : !analysis.hasBearing
          ? "在定子顶面加装高速深沟球轴承端盖，约束转轴径向偏心防扫膛并把摩擦损耗压低至 ~4%。"
          : "导磁定子铁芯与精密滚珠轴承支承已就位。",
      done: step1Done,
      suggestedBlockId: step1Block,
      action: { kind: "block", blockId: step1Block, label: step1Label },
    },
    {
      id: "m2",
      title: "嵌装「三相紫铜集中绕组」（建立电枢载流导体 I·L）",
      hint: !step2Done
        ? "将高槽满率漆包紫铜线圈嵌入定子槽膛（R_ph ≈ 0.21 Ω）；缺少绕组时 I = 0 ⇒ 洛伦兹力 F = B·I·L = 0 N。"
        : `三相紫铜绕组已就位（等效相阻 R = ${analysis.phaseResistanceOhm.toFixed(3)} Ω）。`,
      done: step2Done,
      suggestedBlockId: "motor_atom_windings",
      action: { kind: "block", blockId: "motor_atom_windings", label: "+装紫铜绕组" },
    },
    {
      id: "m3",
      title: "穿入「N42SH 永磁转子与主轴」（注入 7 极对主磁通 Φ_m 与 shaft_tip）",
      hint: !step3Done
        ? "穿入钕铁硼永磁转子轴建立 B_g ≈ 0.85 T 气隙磁场；注意未配电子换相前转子会锁死在单相平衡角！"
        : `7极对永磁转子已就位（K_t = ${analysis.ktNmPerA.toFixed(4)} N·m/A，气隙 δ = ${analysis.airgapMm.toFixed(1)} mm）。`,
      done: step3Done,
      suggestedBlockId: "motor_atom_rotor_pm",
      action: { kind: "block", blockId: "motor_atom_rotor_pm", label: "+装永磁转子" },
    },
    {
      id: "m4",
      title: "加装「三相霍尔传感器 + FOC 电子换相驱动板」（解锁 90° 正交连续旋转）",
      hint: !analysis.hasHall
        ? "先装 120° 三相霍尔传感器实时读取转子磁极电角度 θ_e。"
        : !analysis.hasEsc
          ? "再装 FOC 电子换相驱动板，使定子合成电流矢量始终超前永磁转子 90° 电角度，打破单相磁锁死！"
          : `闭环 FOC 换相已激活：额定 ${analysis.ratedTorqueNm.toFixed(3)} N·m · ${analysis.ratedOmegaRadS} rad/s (${analysis.electricalRatedRpm} RPM, η=${(analysis.efficiency * 100).toFixed(0)}%)。`,
      done: step4Done,
      suggestedBlockId: step4Block,
      action: { kind: "block", blockId: step4Block, label: step4Label },
    },
    {
      id: "m5",
      title: "封装为可复用「自造高速无刷电机」模块（投入火箭/旋翼/四驱车总装）",
      hint: step5Done
        ? "已完成无刷电机模块封装！现在可直接挂入火箭涡轮泵、共轴双旋翼或四驱车轮驱动下游整机。"
        : readyToEncapsulate
          ? `电机物理检验全部通过（P_rated = ${analysis.ratedPowerW} W，堵转 ${analysis.stallTorqueNm.toFixed(2)} N·m），点击封装为可复用动力源模块！`
          : `尚不能封装：${analysis.reason}`,
      done: step5Done,
      ...(readyToEncapsulate && !step5Done
        ? { action: { kind: "encapsulate_engine", label: "封装为无刷电机模块" } }
        : {}),
    },
  ];
}

// ==========================================
// 电机原子吸附定位、快速拼装与 DevicePackage 封装辅助函数
// ==========================================

export function findBestMotorAtomSnapTarget(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  blockId: string,
  preferredParentId?: string,
): { readonly parentNodeId: string; readonly parentMountId: string } | null {
  if (!isMotorAtomBlockId(blockId) || assembly.nodes.length === 0) return null;

  const occupied = new Set(
    assembly.nodes
      .filter((n) => n.parent)
      .map((n) => `${n.parent!.node}::${n.parent!.mount}`),
  );
  const catalog = new Map<string, DevicePackage>(ws.packages.map((p) => [packageKey(p), p]));

  const hasFreeMount = (node: MechanicalAssembly["nodes"][number], mountId: string): boolean => {
    if (occupied.has(`${node.id}::${mountId}`)) return false;
    const pkg = catalog.get(node.packageKey);
    return pkg?.mechanics?.kind === "part" && pkg.mechanics.outputs.some((o) => o.id === mountId);
  };

  // Prefer matching stator root so all motor atoms align coaxially on [X=0, Y=0]
  const stators = assembly.nodes.filter(
    (n) => classifyMotorAtomRole(n.id, n.label, catalog.get(n.packageKey)) === "stator",
  );
  const orderedStators = preferredParentId
    ? [
        ...stators.filter((s) => s.id === preferredParentId),
        ...stators.filter((s) => s.id !== preferredParentId),
      ]
    : stators;

  const desiredStatorMounts: Record<MotorAtomBlockId, readonly string[]> = {
    motor_atom_stator: ["top", "pump_bay", "bottom"],
    motor_atom_bearing: ["bearing_seat", "top"],
    motor_atom_windings: ["winding_slot", "bottom"],
    motor_atom_rotor_pm: ["rotor_bore", "top"],
    motor_atom_hall: ["hall_slot", "bottom", "pos_x"],
    motor_atom_esc: ["esc_pad", "bottom", "neg_x"],
  };

  for (const stator of orderedStators) {
    for (const mountId of desiredStatorMounts[blockId]) {
      if (hasFreeMount(stator, mountId)) {
        return { parentNodeId: stator.id, parentMountId: mountId };
      }
    }
  }

  // Fallback: if rotor attaches after bearing when rotor_bore was occupied, allow bearing's rotor_journal
  if (blockId === "motor_atom_rotor_pm") {
    const bearing = assembly.nodes.find(
      (n) => classifyMotorAtomRole(n.id, n.label, catalog.get(n.packageKey)) === "bearing",
    );
    if (bearing) {
      for (const m of ["rotor_journal", "top"]) {
        if (hasFreeMount(bearing, m)) return { parentNodeId: bearing.id, parentMountId: m };
      }
    }
  }

  // Fallback to any free mount on preferredParent or root
  const candidates = preferredParentId
    ? [
        ...assembly.nodes.filter((n) => n.id === preferredParentId),
        ...assembly.nodes.filter((n) => n.id !== preferredParentId),
      ]
    : assembly.nodes;

  for (const cand of candidates) {
    const pkg = catalog.get(cand.packageKey);
    if (pkg?.mechanics?.kind !== "part") continue;
    const free = pkg.mechanics.outputs.find(
      (o) =>
        o.id !== "center" &&
        o.id !== "pos_z" &&
        o.id !== "neg_z" &&
        !occupied.has(`${cand.id}::${o.id}`),
    );
    if (free) return { parentNodeId: cand.id, parentMountId: free.id };
  }

  return null;
}

function motorAtomMatingInputAndExplode(
  mountId: string,
  bounds: readonly [number, number, number],
): { inputPosMm: [number, number, number]; explodeVecMm: [number, number, number] } {
  const [dx, dy, dz] = bounds;
  switch (mountId) {
    case "bottom":
    case "neg_z":
      return { inputPosMm: [0, 0, dz / 2], explodeVecMm: [0, 0, -65] };
    case "pos_x":
      return { inputPosMm: [-dx / 2, 0, 0], explodeVecMm: [70, 0, 0] };
    case "neg_x":
      return { inputPosMm: [dx / 2, 0, 0], explodeVecMm: [-70, 0, 0] };
    case "pos_y":
      return { inputPosMm: [0, -dy / 2, 0], explodeVecMm: [0, 70, 0] };
    case "neg_y":
      return { inputPosMm: [0, dy / 2, 0], explodeVecMm: [0, -70, 0] };
    case "center":
    case "pump_bay":
      return { inputPosMm: [0, 0, 0], explodeVecMm: [0, 0, 55] };
    case "hall_slot":
      return { inputPosMm: [0, 0, -dz / 2], explodeVecMm: [0, 0, -55] };
    case "esc_pad":
      return { inputPosMm: [0, 0, -dz / 2], explodeVecMm: [0, 0, -80] };
    default:
      return { inputPosMm: [0, 0, -dz / 2], explodeVecMm: [0, 0, 65] };
  }
}

function installUniqueAtomPackage(
  ws: TwinWorkspace,
  candidate: DevicePackage,
): { workspace: TwinWorkspace; pkg: DevicePackage } {
  const byKey = new Map(ws.packages.map((p) => [packageKey(p), p]));
  let picked = candidate;
  const hit = byKey.get(packageKey(candidate));
  if (hit && JSON.stringify(hit) !== JSON.stringify(candidate)) {
    for (let i = 2; i <= 128; i++) {
      const bumped = parseDevicePackage({ ...candidate, revision: `${candidate.revision}-${i}` });
      const existing = byKey.get(packageKey(bumped));
      if (!existing || JSON.stringify(existing) === JSON.stringify(bumped)) {
        picked = existing ?? bumped;
        break;
      }
    }
  } else if (hit) {
    picked = hit;
  }

  const nextWs = ws.packages.some((p) => packageKey(p) === packageKey(picked))
    ? parseWorkspace(ws)
    : installPackage(ws, picked);
  return { workspace: nextWs, pkg: picked };
}

export function placeMotorAtomRoot(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  blockId: MotorAtomBlockId,
): { workspace: TwinWorkspace; assembly: MechanicalAssembly; addedNodeId: string } {
  const block = SANDBOX_MOTOR_ATOM_BLOCKS.find((b) => b.id === blockId);
  if (!block) throw new Error(`未找到电机原子积木：${blockId}`);

  const rawPkg = buildPrimitivePartPackage({
    manufacturer: "构元电机原子库",
    model: block.name,
    revision: "M1",
    title: `${block.name}（电机基准件）`,
    primitive: { ...block.spec },
    joint: block.defaultJoint,
    input: { positionMm: [0, 0, 0], quatWxyz: Q_ID },
    extraOutputs: block.extraOutputs,
    behavior: block.behavior,
  });
  const { workspace: nextWs, pkg } = installUniqueAtomPackage(ws, rawPkg);
  const addedNodeId = `${blockId}_1`;
  const outMount = block.extraOutputs?.some((o) => o.id === "shaft_tip") ? "shaft_tip" : "top";

  const nextAssembly = parseMechanicalAssembly({
    ...assembly,
    nodes: [
      {
        id: addedNodeId,
        label: block.name,
        packageKey: packageKey(pkg),
        parent: null,
        explodeStep: 0,
        ...(block.defaultJointMode ? { jointMode: block.defaultJointMode } : {}),
      },
    ],
    output: { node: addedNodeId, mount: outMount },
    commands: block.defaultJoint.type !== "fixed" ? { [addedNodeId]: 0 } : {},
  });

  return { workspace: nextWs, assembly: nextAssembly, addedNodeId };
}

export function snapMotorAtomBlock(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  blockId: MotorAtomBlockId,
  parentNodeId?: string,
  parentMountId?: string,
): { workspace: TwinWorkspace; assembly: MechanicalAssembly; addedNodeId: string } {
  if (assembly.nodes.length === 0) {
    return placeMotorAtomRoot(ws, assembly, blockId);
  }
  const block = SANDBOX_MOTOR_ATOM_BLOCKS.find((b) => b.id === blockId);
  if (!block) throw new Error(`未找到电机原子积木：${blockId}`);

  let resolvedParentId = parentNodeId;
  let resolvedMountId = parentMountId;
  if (!resolvedParentId || !resolvedMountId) {
    const snap = findBestMotorAtomSnapTarget(ws, assembly, blockId, parentNodeId);
    if (!snap) throw new Error(`当前电机装配没有空闲安装点可供挂载 ${block.name}。`);
    resolvedParentId = snap.parentNodeId;
    resolvedMountId = snap.parentMountId;
  }

  const parentNode = assembly.nodes.find((n) => n.id === resolvedParentId);
  if (!parentNode) throw new Error(`父节点不存在：${resolvedParentId}`);

  const bounds = primitiveBoundingBoxMm(block.spec);
  const { inputPosMm, explodeVecMm } = motorAtomMatingInputAndExplode(resolvedMountId, bounds);

  const rawPkg = buildPrimitivePartPackage({
    manufacturer: "构元电机原子库",
    model: block.name,
    revision: "M1",
    title: `${block.name}（电机原子装配）`,
    primitive: { ...block.spec },
    joint: block.defaultJoint,
    input: { positionMm: inputPosMm, quatWxyz: Q_ID },
    extraOutputs: block.extraOutputs,
    behavior: block.behavior,
  });
  const { workspace: nextWs, pkg } = installUniqueAtomPackage(ws, rawPkg);

  let idx = 1;
  while (assembly.nodes.some((n) => n.id === `${blockId}_${idx}`)) idx++;
  const addedNodeId = `${blockId}_${idx}`;

  const nextOutput =
    blockId === "motor_atom_rotor_pm"
      ? { node: addedNodeId, mount: "shaft_tip" }
      : assembly.output;

  const nextAssembly = parseMechanicalAssembly({
    ...assembly,
    nodes: [
      ...assembly.nodes,
      {
        id: addedNodeId,
        label: block.name,
        packageKey: packageKey(pkg),
        parent: { node: resolvedParentId, mount: resolvedMountId },
        explodeStep: (parentNode.explodeStep ?? 0) + 1,
        explodeVectorMm: explodeVecMm,
        ...(block.defaultJointMode ? { jointMode: block.defaultJointMode } : {}),
      },
    ],
    output: nextOutput,
    commands:
      block.defaultJoint.type !== "fixed"
        ? { ...assembly.commands, [addedNodeId]: 0 }
        : assembly.commands,
  });

  return { workspace: nextWs, assembly: nextAssembly, addedNodeId };
}

/**
 * 构建一套从 0 拼装的完整 6 原子无刷电机标准装配（可用于测试、模板或一键封装）。
 */
export function buildCompleteFromZeroMotorAssembly(options?: {
  includeBearing?: boolean;
  includeWindings?: boolean;
  includePmRotor?: boolean;
  includeHall?: boolean;
  includeEsc?: boolean;
  assemblyId?: string;
  assemblyName?: string;
}): { workspace: TwinWorkspace; assembly: MechanicalAssembly } {
  const includeBearing = options?.includeBearing ?? true;
  const includeWindings = options?.includeWindings ?? true;
  const includePmRotor = options?.includePmRotor ?? true;
  const includeHall = options?.includeHall ?? true;
  const includeEsc = options?.includeEsc ?? true;

  let ws = emptyWorkspace();
  let asm = parseMechanicalAssembly({
    schemaVersion: 1,
    kind: "mechanical-assembly",
    id: options?.assemblyId ?? "motor-from-zero",
    name: options?.assemblyName ?? "自造 N42SH 高速无刷电机",
    baseMobility: "fixed",
    nodes: [],
    output: { node: "", mount: "" },
    commands: {},
  });

  const sStator = placeMotorAtomRoot(ws, asm, "motor_atom_stator");
  ws = sStator.workspace;
  asm = sStator.assembly;

  if (includeBearing) {
    const sBearing = snapMotorAtomBlock(ws, asm, "motor_atom_bearing", sStator.addedNodeId, "bearing_seat");
    ws = sBearing.workspace;
    asm = sBearing.assembly;
  }
  if (includeWindings) {
    const sWindings = snapMotorAtomBlock(ws, asm, "motor_atom_windings", sStator.addedNodeId, "winding_slot");
    ws = sWindings.workspace;
    asm = sWindings.assembly;
  }
  if (includePmRotor) {
    const sRotor = snapMotorAtomBlock(ws, asm, "motor_atom_rotor_pm", sStator.addedNodeId, "rotor_bore");
    ws = sRotor.workspace;
    asm = sRotor.assembly;
  }
  if (includeHall) {
    const sHall = snapMotorAtomBlock(ws, asm, "motor_atom_hall", sStator.addedNodeId, "hall_slot");
    ws = sHall.workspace;
    asm = sHall.assembly;
  }
  if (includeEsc) {
    const sEsc = snapMotorAtomBlock(ws, asm, "motor_atom_esc", sStator.addedNodeId, "esc_pad");
    ws = sEsc.workspace;
    asm = sEsc.assembly;
  }

  ws = { ...ws, mechanisms: [asm] };
  return { workspace: ws, assembly: asm };
}

function remapVec3FromZToAxis(
  pos: readonly [number, number, number],
  axis: AxisDir,
): [number, number, number] {
  const [x, y, z] = pos;
  if (axis === "z") return [x, y, z];
  if (axis === "y") return [x, z, y];
  return [z, y, x];
}

function reorientPrimitiveFromZToAxis(
  spec: PrimitivePartSpec,
  targetAxis: AxisDir,
): PrimitivePartSpec {
  if (targetAxis === "z") return spec;
  switch (spec.shape) {
    case "cylinder":
    case "tube":
    case "extrusion_profile":
    case "lead_screw":
    case "servo_motor_body":
    case "cone":
    case "bearing_pillow": {
      if (spec.shape === "bearing_pillow") {
        const [bx, by, bz] = remapVec3FromZToAxis(
          [spec.widthMm, spec.depthMm, spec.heightMm],
          targetAxis,
        );
        return {
          ...spec,
          widthMm: Math.abs(bx),
          depthMm: Math.abs(by),
          heightMm: Math.abs(bz),
          axis: targetAxis,
        };
      }
      return { ...spec, axis: targetAxis };
    }
    case "box": {
      const [bx, by, bz] = remapVec3FromZToAxis(
        [spec.widthMm, spec.depthMm, spec.heightMm],
        targetAxis,
      );
      return {
        ...spec,
        widthMm: Math.abs(bx),
        depthMm: Math.abs(by),
        heightMm: Math.abs(bz),
      };
    }
    case "plate": {
      if (targetAxis === "y") {
        return {
          shape: "box",
          widthMm: spec.widthMm,
          depthMm: spec.thicknessMm,
          heightMm: spec.depthMm,
          ...(spec.finish ? { finish: spec.finish } : {}),
        };
      }
      return {
        shape: "box",
        widthMm: spec.thicknessMm,
        depthMm: spec.depthMm,
        heightMm: spec.widthMm,
        ...(spec.finish ? { finish: spec.finish } : {}),
      };
    }
    default:
      return spec;
  }
}

export interface EncapsulateMotorOptions {
  readonly manufacturer?: string;
  readonly model?: string;
  readonly revision?: string;
  readonly shaftAxis?: AxisDir;
  readonly busVoltageV?: number;
}

/**
 * 将用户在沙盒拼出的无刷电机装配体封装为标准 `DevicePackage`（`mechanics: { kind: "assembly", assembly }`）：
 * - 自动把子总成输出口定位到永磁转子的 `shaft_tip`，使下游叶轮/桨叶/橡胶车轮挂载在真实旋转出轴端；
 * - 支持按 `shaftAxis: "z" | "y" | "x"` 输出 Z 轴动力源（火箭电泵/直升机旋翼）或 Y 轴轮毂电机（四驱小车）；
 * - 完整保留内部 6 类电磁/机械原子部件及涌现铭牌参数，供 `deriveEmergentMotorPhysics` 与 `resolveNodeEmergentMotor` 递归解析。
 */
export function encapsulateMotorAsDevicePackage(
  ws: TwinWorkspace,
  assembly: MechanicalAssembly,
  options?: EncapsulateMotorOptions,
): {
  readonly workspace: TwinWorkspace;
  readonly motorPackage: DevicePackage;
  readonly motorPackageKey: string;
  readonly analysis: EmergentMotorAnalysis;
} {
  if (assembly.nodes.length === 0) {
    throw new Error("当前电机工作台为空，请先装入电机原子零件后再封装。");
  }
  const issues = inspectMechanicalAssembly(ws, assembly);
  if (issues.length > 0) {
    throw new Error(`电机装配尚未闭合，无法封装：\n${issues.join("\n")}`);
  }

  const targetAxis: AxisDir = options?.shaftAxis ?? "z";
  const catalog = new Map<string, DevicePackage>(ws.packages.map((p) => [packageKey(p), p]));
  let nextWs = parseWorkspace(ws);
  const pkgRemap = new Map<string, string>();

  if (targetAxis !== "z") {
    for (const node of assembly.nodes) {
      const origPkg = catalog.get(node.packageKey);
      if (!origPkg || origPkg.mechanics?.kind !== "part") continue;
      if (pkgRemap.has(node.packageKey)) continue;

      const nextPrim = origPkg.primitive
        ? reorientPrimitiveFromZToAxis(origPkg.primitive, targetAxis)
        : undefined;
      const nextInput: MechanicalFrame = {
        positionMm: remapVec3FromZToAxis(origPkg.mechanics.input.positionMm, targetAxis),
        quatWxyz: origPkg.mechanics.input.quatWxyz,
      };
      const origJoint = origPkg.mechanics.joint;
      const nextJoint: MechanicalPart["joint"] =
        origJoint.type === "fixed"
          ? origJoint
          : {
              ...origJoint,
              axis: remapVec3FromZToAxis(origJoint.axis, targetAxis),
            };
      const nextOutputs = origPkg.mechanics.outputs.map((out) => ({
        id: out.id,
        positionMm: remapVec3FromZToAxis(out.positionMm, targetAxis),
        quatWxyz: out.quatWxyz,
      }));

      const reorientedCandidate = parseDevicePackage({
        ...origPkg,
        revision: `${origPkg.revision}-${targetAxis.toUpperCase()}`,
        ...(nextPrim ? { primitive: nextPrim } : {}),
        mechanics: {
          kind: "part",
          input: nextInput,
          joint: nextJoint,
          outputs: nextOutputs,
        },
      });
      const installed = installUniqueAtomPackage(nextWs, reorientedCandidate);
      nextWs = installed.workspace;
      pkgRemap.set(node.packageKey, packageKey(installed.pkg));
    }
  }

  const updatedCatalog = new Map<string, DevicePackage>(
    nextWs.packages.map((p) => [packageKey(p), p]),
  );

  // Locate rotor node so packaged motor exposes `shaft_tip` as its `out` endpoint
  const rotorNode = assembly.nodes.find((n) => {
    const pk = pkgRemap.get(n.packageKey) ?? n.packageKey;
    return classifyMotorAtomRole(n.id, n.label, updatedCatalog.get(pk)) === "pm_rotor";
  });

  let desiredOutput = assembly.output;
  if (rotorNode) {
    const rotorPkg = updatedCatalog.get(pkgRemap.get(rotorNode.packageKey) ?? rotorNode.packageKey);
    const hasShaftTip =
      rotorPkg?.mechanics?.kind === "part" &&
      rotorPkg.mechanics.outputs.some((o) => o.id === "shaft_tip");
    desiredOutput = {
      node: rotorNode.id,
      mount: hasShaftTip ? "shaft_tip" : "top",
    };
  }

  // Strip `materialId` per packagedAssembly contract while preserving jointMode & labels
  const cleanNodes: MechanicalAssembly["nodes"] = assembly.nodes.map((n) => ({
    id: n.id,
    packageKey: pkgRemap.get(n.packageKey) ?? n.packageKey,
    parent: n.parent,
    ...(n.label ? { label: n.label } : {}),
    ...(n.explodeStep !== undefined ? { explodeStep: n.explodeStep } : {}),
    ...(n.explodeVectorMm
      ? { explodeVectorMm: remapVec3FromZToAxis(n.explodeVectorMm, targetAxis) }
      : {}),
    ...(n.jointMode ? { jointMode: n.jointMode } : {}),
    ...(n.coupledTo ? { coupledTo: n.coupledTo } : {}),
    ...(n.thruster ? { thruster: n.thruster } : {}),
  }));

  const packagedInnerAssembly = parseMechanicalAssembly({
    ...assembly,
    id: `${assembly.id}-${targetAxis}`.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 64) || "encap-motor",
    baseMobility: "fixed",
    nodes: cleanNodes,
    output: desiredOutput,
  });

  const analysis = deriveEmergentMotorPhysics(nextWs, packagedInnerAssembly, {
    busVoltageV: options?.busVoltageV,
  });

  const derivedParameters: Record<string, DeviceParameterEntry> = {
    busVoltageV: {
      status: "derived",
      value: analysis.busVoltageV,
      unit: "V",
      label: "额定母线电压",
    },
    phaseResistanceOhm: {
      status: "derived",
      value: analysis.phaseResistanceOhm,
      unit: "Ohm",
      label: "等效绕组相阻",
    },
    ratedTorqueNm: {
      status: "derived",
      value: analysis.ratedTorqueNm,
      unit: "N.m",
      label: "涌现额定转矩",
    },
    stallTorqueNm: {
      status: "derived",
      value: analysis.stallTorqueNm,
      unit: "N.m",
      label: "涌现堵转转矩",
    },
    ratedOmegaRadS: {
      status: "derived",
      value: analysis.ratedOmegaRadS,
      unit: "rad/s",
      label: "仿真额定角速度",
    },
    electricalRatedRpm: {
      status: "derived",
      value: analysis.electricalRatedRpm,
      unit: "rpm",
      label: "真实电磁额定转速",
    },
    ratedPowerW: {
      status: "derived",
      value: analysis.ratedPowerW,
      unit: "W",
      label: "涌现额定机械功率",
    },
    efficiencyPct: {
      status: "derived",
      value: Number((analysis.efficiency * 100).toFixed(1)),
      unit: "%",
      label: "机电总效率",
    },
  };

  const manufacturer = options?.manufacturer?.trim() || "自造电机工坊";
  const defaultModel =
    targetAxis === "y"
      ? "自造无刷轮毂电机 (Y轴总成)"
      : "自造高速无刷电机 (Z轴总成)";
  const model = options?.model?.trim() || defaultModel;
  const revision = options?.revision?.trim() || "MZ1";

  const candidatePkg = parseDevicePackage({
    schemaVersion: 1,
    manufacturer,
    model,
    revision,
    source: {
      kind: "local",
      url: "",
      title: `${model} · 从 0 原子电磁封装`,
      locator: `原子装配 ${packagedInnerAssembly.id}`,
      excerpt: analysis.equationSummary,
    },
    ports: [],
    rules: [],
    mechanics: {
      kind: "assembly",
      assembly: packagedInnerAssembly,
    },
    parameters: derivedParameters,
  });

  const installedMotor = installUniqueAtomPackage(nextWs, candidatePkg);

  return {
    workspace: installedMotor.workspace,
    motorPackage: installedMotor.pkg,
    motorPackageKey: packageKey(installedMotor.pkg),
    analysis,
  };
}
