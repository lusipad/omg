import { nextStructureRevision } from "@contracts/device-composition-edit";
import { upsertFactoryLayout, type FactoryLayout } from "@contracts/factory";
import {
  buildServoMotor,
  installMotorOnFactoryAxis,
  resolveServoMotor,
  setMotorAxisTarget,
  type MotorAxisParameters,
} from "@contracts/motor-assembly";
import { packageKey, parseDevicePackage, type DevicePackage } from "@contracts/twin-device";
import { emptyWorkspace, installDeviceDependencies, installPackage, type TwinWorkspace } from "@contracts/twin-simulation";
import motorKitRaw from "../../public/assemblies/motor-kit/components.library.json";
import { nearestSample } from "./axis-response";
import type { MotorAxisResult, MotorAxisSample } from "./modelica-motor-runtime";

export type PmsmPartRole = "stator" | "rotor" | "bearing";
export type StatorModelId = "S40-STD" | "S40-HL";
export type RotorModelId = "R40-STD" | "R40-HI";
export type BearingModelId = "B08-STD" | "B08-HI";

export interface PmsmPartSelection {
  readonly stator: StatorModelId;
  readonly rotor: RotorModelId;
  readonly bearing: BearingModelId;
}

export const DEFAULT_PMSM_SELECTION: PmsmPartSelection = {
  stator: "S40-STD",
  rotor: "R40-STD",
  bearing: "B08-STD",
};

export const EDU_CNC_X_AXIS_SPEC = {
  id: "x",
  name: "X 轴",
  fit: "EDU-FRAME-40",
  modelRef: { id: "GouyuanMotor.CncFeedAxis", version: "1.0.0" },
  leadMmPerRev: 5,
  tableMassKg: 5,
  driveVoltageLimitV: 24,
  driveCurrentLimitA: 4,
  driveSpeedLimitRpm: 2500,
  driveReferenceInertiaKgM2: 0.00004,
  currentGainOhm: 8,
  source:
    "构元教学 X 轴调试工况。水平无损丝杠 5 mm/rev、移动质量 5 kg、理想位置反馈。q 轴电压幅值上限 24 V、电流指令上限 4 A、速度指令上限 2500 rpm。驱动整定参考惯量 4×10⁻⁵ kg·m²，电流环比例增益 8 Ω。",
} as const;

export interface NativeDassl100MsRef {
  readonly positionMm: number;
  readonly velocityMmS: number;
  readonly speedRpm: number;
  readonly currentA: number;
  readonly motorTorqueNm: number;
}

/** OpenModelica 1.27.2 原生 DASSL 在 +10 mm 阶跃下 t = 100 ms 的归档参考值（见 docs/零件装配伺服电机.md）。 */
export const NATIVE_DASSL_100MS_BY_TAG: Readonly<Record<string, NativeDassl100MsRef>> = {
  "STD-STD-STD": { positionMm: 6.41533, velocityMmS: 44.1855, speedRpm: 530.226, currentA: -0.016749, motorTorqueNm: -0.002261 },
  "HL-STD-STD": { positionMm: 6.42293, velocityMmS: 44.12708, speedRpm: 529.525, currentA: -0.017316, motorTorqueNm: -0.002338 },
  "STD-HI-STD": { positionMm: 5.68742, velocityMmS: 61.05818, speedRpm: 732.698, currentA: -0.131463, motorTorqueNm: -0.017747 },
  "STD-STD-HI": { positionMm: 5.4748, velocityMmS: 40.76795, speedRpm: 489.215, currentA: 0.194216, motorTorqueNm: 0.026219 },
};

const MOTOR_KIT_PACKAGES: readonly DevicePackage[] = motorKitRaw.packages.map((raw) => parseDevicePackage(raw));

export function calculateScrewBacklash(backlashUm: number, leadMmPerRev: 5 | 10 = 5) {
  const clampedUm = Math.max(0, Math.min(30, backlashUm));
  const deadbandUm = clampedUm;
  const halfBandUm = clampedUm / 2;
  const lostMotionDeg = ((clampedUm / 1000) / leadMmPerRev) * 360;
  const umPerDeg = (leadMmPerRev * 1000) / 360;
  const caution = clampedUm > 15;
  const verdict =
    clampedUm === 0
      ? "理想零间隙配合"
      : caution
        ? "换向空程偏大"
        : "常规预紧空程";
  return {
    backlashUm: clampedUm,
    leadMmPerRev,
    deadbandUm,
    halfBandUm,
    lostMotionDeg,
    umPerDeg,
    caution,
    verdict,
  };
}

export function pmsmRevisionTag(selection: PmsmPartSelection): string {
  return `${selection.stator.slice(4)}-${selection.rotor.slice(4)}-${selection.bearing.slice(4)}`;
}

export function pmsmSelectionSummary(selection: PmsmPartSelection): string {
  return `${selection.stator} + ${selection.rotor} + 2×${selection.bearing}`;
}

export function pmsmShortLabel(selection: PmsmPartSelection): string {
  const tag = pmsmRevisionTag(selection);
  if (tag === "STD-STD-STD") return "标准电机 (STD)";
  if (tag === "HL-STD-STD") return "高电感定子 (S40-HL)";
  if (tag === "STD-HI-STD") return "重惯量转子 (R40-HI)";
  if (tag === "STD-STD-HI") return "高阻尼轴承 (B08-HI)";
  return pmsmSelectionSummary(selection);
}

export function togglePmsmPart(selection: PmsmPartSelection, role: PmsmPartRole): PmsmPartSelection {
  if (role === "stator") {
    return { ...selection, stator: selection.stator === "S40-STD" ? "S40-HL" : "S40-STD" };
  }
  if (role === "rotor") {
    return { ...selection, rotor: selection.rotor === "R40-STD" ? "R40-HI" : "R40-STD" };
  }
  return { ...selection, bearing: selection.bearing === "B08-STD" ? "B08-HI" : "B08-STD" };
}

export function installMotorKitIntoWorkspace(base: TwinWorkspace = emptyWorkspace()): TwinWorkspace {
  return MOTOR_KIT_PACKAGES.reduce(installPackage, base);
}

function findKitKey(ws: TwinWorkspace, model: string): string {
  const pkg = ws.packages.find((item) => item.manufacturer === "构元教学件" && item.model === model && item.revision === "1");
  if (!pkg) throw new Error(`未找到教学电机零件 ${model} @ 1。`);
  return packageKey(pkg);
}

export interface ResolvedPmsmFeedAxis {
  readonly selection: PmsmPartSelection;
  readonly revisionTag: string;
  readonly workspace: TwinWorkspace;
  readonly motorPackage: DevicePackage;
  readonly motorKey: string;
  readonly stator: DevicePackage;
  readonly rotor: DevicePackage;
  readonly bearing: DevicePackage;
  readonly parameters: MotorAxisParameters;
  readonly airgapMm: number;
  readonly fluxLinkageWb: number;
  readonly ktNmPerA: number;
  readonly peakTorqueNm: number;
  readonly electricalTauMs: number;
  readonly tableReflectedInertiaKgM2: number;
  readonly totalInertiaKgM2: number;
  readonly rotorInertiaSharePct: number;
  readonly totalBearingViscousNmS: number;
  readonly nativeRef100Ms?: NativeDassl100MsRef;
}

export function resolvePmsmFeedAxis(
  selection: PmsmPartSelection,
  targetMm = 10,
  baseWorkspace?: TwinWorkspace,
): ResolvedPmsmFeedAxis {
  const withKit = installMotorKitIntoWorkspace(baseWorkspace ?? emptyWorkspace());
  const revisionTag = pmsmRevisionTag(selection);
  const motorPackage = buildServoMotor(withKit, {
    manufacturer: "构元自组",
    model: "EDU-40 自组伺服电机",
    revision: revisionTag,
    statorKey: findKitKey(withKit, selection.stator),
    rotorKey: findKitKey(withKit, selection.rotor),
    bearingKey: findKitKey(withKit, selection.bearing),
  });
  const workspace = installPackage(withKit, motorPackage);
  const motorKey = packageKey(motorPackage);
  const resolved = resolveServoMotor(workspace, motorKey);
  const statorBoreMm = resolved.stator.composition?.ratings?.statorBoreMm?.value ?? 24;
  const rotorDiameterMm = resolved.rotor.composition?.ratings?.rotorDiameterMm?.value ?? 23;
  const airgapMm = (statorBoreMm - rotorDiameterMm) / 2;

  const parameters: MotorAxisParameters = {
    ...resolved.parameters,
    targetMm,
    leadMmPerRev: EDU_CNC_X_AXIS_SPEC.leadMmPerRev,
    tableMassKg: EDU_CNC_X_AXIS_SPEC.tableMassKg,
    driveVoltageLimitV: EDU_CNC_X_AXIS_SPEC.driveVoltageLimitV,
    driveCurrentLimitA: EDU_CNC_X_AXIS_SPEC.driveCurrentLimitA,
    driveSpeedLimitRpm: EDU_CNC_X_AXIS_SPEC.driveSpeedLimitRpm,
    driveReferenceInertiaKgM2: EDU_CNC_X_AXIS_SPEC.driveReferenceInertiaKgM2,
    currentGainOhm: EDU_CNC_X_AXIS_SPEC.currentGainOhm,
  };

  const fluxLinkageWb = parameters.windingTurns * parameters.windingFactor * parameters.rotorFluxWb;
  const ktNmPerA = 1.5 * parameters.polePairs * fluxLinkageWb;
  const peakTorqueNm = ktNmPerA * Math.min(parameters.windingCurrentLimitA, parameters.driveCurrentLimitA);
  const electricalTauMs = (parameters.qInductanceH / (parameters.phaseResistanceOhm + parameters.currentGainOhm)) * 1000;
  const screwRadiusM = parameters.leadMmPerRev / (2000 * Math.PI);
  const tableReflectedInertiaKgM2 = parameters.tableMassKg * screwRadiusM * screwRadiusM;
  const totalInertiaKgM2 = parameters.rotorInertiaKgM2 + tableReflectedInertiaKgM2;
  const rotorInertiaSharePct = (parameters.rotorInertiaKgM2 / totalInertiaKgM2) * 100;
  const totalBearingViscousNmS = parameters.bearingViscousNmS * parameters.bearingCount;
  const nativeRef100Ms = targetMm === 10 ? NATIVE_DASSL_100MS_BY_TAG[revisionTag] : undefined;

  return {
    selection,
    revisionTag,
    workspace,
    motorPackage,
    motorKey,
    stator: resolved.stator,
    rotor: resolved.rotor,
    bearing: resolved.bearing,
    parameters,
    airgapMm,
    fluxLinkageWb,
    ktNmPerA,
    peakTorqueNm,
    electricalTauMs,
    tableReflectedInertiaKgM2,
    totalInertiaKgM2,
    rotorInertiaSharePct,
    totalBearingViscousNmS,
    nativeRef100Ms,
  };
}

export const CUTAWAY_NODE_BY_ROLE: Readonly<Record<PmsmPartRole, string>> = {
  stator: "stator_core",
  rotor: "rotor_shaft",
  bearing: "front_bearing",
};

export function roleForCutawayNode(nodeId: string): PmsmPartRole | null {
  if (!nodeId) return null;
  if (
    nodeId === "stator_core" ||
    nodeId.startsWith("stator_coil_") ||
    nodeId === "stator_housing" ||
    nodeId.startsWith("fin_") ||
    nodeId === "pt1000_probe"
  ) {
    return "stator";
  }
  if (
    nodeId === "rotor_shaft" ||
    nodeId === "rotor_core" ||
    nodeId.startsWith("magnet_") ||
    nodeId === "brake_disc" ||
    nodeId === "encoder_codewheel" ||
    nodeId === "diaphragm_coupling"
  ) {
    return "rotor";
  }
  if (nodeId === "front_bearing" || nodeId === "rear_bearing") {
    return "bearing";
  }
  return null;
}

export interface PmsmTrialSnapshot {
  readonly signature: string;
  readonly selection: PmsmPartSelection;
  readonly targetMm: number;
  readonly parameters: MotorAxisParameters;
  readonly result: MotorAxisResult;
}

export function pmsmRunSignature(selection: PmsmPartSelection, targetMm: number): string {
  return `${pmsmRevisionTag(selection)}:${targetMm}`;
}

export function describePmsmRunChanges(base: PmsmTrialSnapshot, current: { selection: PmsmPartSelection; targetMm: number }): string[] {
  const changes: string[] = [];
  if (base.selection.stator !== current.selection.stator) {
    changes.push(`定子 ${base.selection.stator} → ${current.selection.stator}`);
  }
  if (base.selection.rotor !== current.selection.rotor) {
    changes.push(`转子 ${base.selection.rotor} → ${current.selection.rotor}`);
  }
  if (base.selection.bearing !== current.selection.bearing) {
    changes.push(`轴承 ${base.selection.bearing} → ${current.selection.bearing}`);
  }
  if (base.targetMm !== current.targetMm) {
    changes.push(`目标位移 ${base.targetMm > 0 ? "+" : ""}${base.targetMm} mm → ${current.targetMm > 0 ? "+" : ""}${current.targetMm} mm`);
  }
  return changes;
}

export function comparePmsmRunsAtTime(
  baseline: PmsmTrialSnapshot,
  current: PmsmTrialSnapshot,
  timeMs: number,
): {
  readonly aligned: boolean;
  readonly timeMs: number;
  readonly baseSample: MotorAxisSample;
  readonly currentSample: MotorAxisSample;
  readonly deltaPositionMm: number;
  readonly deltaVelocityMmS: number;
  readonly deltaAngleDeg: number;
  readonly deltaSpeedRpm: number;
  readonly deltaCurrentA: number;
  readonly deltaTorqueNm: number;
  readonly changes: string[];
} {
  const curIdx = nearestSample(current.result.samples, timeMs);
  const currentSample = current.result.samples[curIdx]!;
  const baseIdx = nearestSample(baseline.result.samples, currentSample.timeMs);
  const baseSample = baseline.result.samples[baseIdx]!;
  const aligned = Math.abs(baseSample.timeMs - currentSample.timeMs) < 1e-6;
  return {
    aligned,
    timeMs: currentSample.timeMs,
    baseSample,
    currentSample,
    deltaPositionMm: currentSample.positionMm - baseSample.positionMm,
    deltaVelocityMmS: currentSample.velocityMmS - baseSample.velocityMmS,
    deltaAngleDeg: currentSample.angleDeg - baseSample.angleDeg,
    deltaSpeedRpm: currentSample.speedRpm - baseSample.speedRpm,
    deltaCurrentA: currentSample.currentA - baseSample.currentA,
    deltaTorqueNm: currentSample.motorTorqueNm - baseSample.motorTorqueNm,
    changes: describePmsmRunChanges(baseline, current),
  };
}

export function motorAxisSamplesToCsv(samples: readonly MotorAxisSample[], targetMm: number): string {
  const header = "time_ms,target_mm,position_mm,velocity_mm_s,angle_deg,speed_rpm,current_A,motor_torque_Nm";
  const rows = samples.map((s) =>
    [s.timeMs, targetMm, s.positionMm, s.velocityMmS, s.angleDeg, s.speedRpm, s.currentA, s.motorTorqueNm].join(","),
  );
  return "\uFEFF" + [header, ...rows].join("\r\n") + "\r\n";
}

/**
 * 将当前自组电机修订无损写入工程并挂载到 CNC-A 的 X 轴，供一键下钻至专业电机装机台与三轴圆槽加工台。
 */
export function installCustomMotorIntoCncWorkspace(
  userWorkspace: TwinWorkspace,
  factorySourceWorkspace: TwinWorkspace,
  selection: PmsmPartSelection,
  targetMm: number,
): { workspace: TwinWorkspace; layout: FactoryLayout; motorKey: string } {
  const existingFactory = userWorkspace.factories?.find((f) =>
    f.resources.some((r) => {
      if (r.id !== "cnc-a") return false;
      const pkg = userWorkspace.packages.find((p) => packageKey(p) === r.packageKey);
      return pkg?.axisPorts?.some((port) => port.id === "x" && port.fit === EDU_CNC_X_AXIS_SPEC.fit);
    }),
  );

  let mergedWs = userWorkspace;
  let targetLayout: FactoryLayout;

  if (existingFactory) {
    targetLayout = existingFactory;
  } else {
    const templateLayout = factorySourceWorkspace.factories?.[0];
    if (!templateLayout) throw new Error("标准数控车间模板缺少可挂载的机床布局。");
    const rootKeys = templateLayout.resources.map((r) => r.packageKey);
    mergedWs = installDeviceDependencies(mergedWs, factorySourceWorkspace.packages, rootKeys);
    targetLayout = templateLayout;
  }

  const resolved = resolvePmsmFeedAxis(selection, targetMm, mergedWs);
  mergedWs = resolved.workspace;

  const cncResource = targetLayout.resources.find((r) => r.id === "cnc-a");
  if (!cncResource) throw new Error("车间布局中未找到 CNC-A 机床实例。");

  const newRootRev = nextStructureRevision(mergedWs, cncResource.packageKey);
  const mounted = installMotorOnFactoryAxis(mergedWs, targetLayout, "cnc-a", "x", resolved.motorKey, newRootRev);
  const layoutWithTarget = setMotorAxisTarget(mounted.layout, "cnc-a", "x", targetMm);
  const finalWorkspace = upsertFactoryLayout(mounted.workspace, layoutWithTarget);

  return {
    workspace: finalWorkspace,
    layout: layoutWithTarget,
    motorKey: resolved.motorKey,
  };
}
