import library from "../public/modelica/motor-library.json";
import { solveArticulatedAssembly } from "./articulated-kinematics";
import type { MechanicalAssembly } from "./mechanical-assembly";
import { DQ_SCALE, DRIVE_MOTOR_FIT, resolveServoMotor } from "./motor-assembly";
import { encapsulateMotorAsDevicePackage, MOTOR_TURNS_PER_PHASE, MOTOR_WINDING_FACTOR, type MotorAtomRole } from "./motor-from-zero";
import { pickUniqueRevision } from "./sandbox-challenges";
import { packageKey, parseDevicePackage, type DevicePackage } from "./twin-device";
import { installPackage, type TwinWorkspace } from "./twin-simulation";

export { DQ_SCALE, DRIVE_MOTOR_FIT };

export function isBuiltMotor(pkg: DevicePackage | undefined) {
  return pkg?.motorPhysics?.kind === "motor" && pkg.motorPhysics.fit === DRIVE_MOTOR_FIT &&
    pkg.mechanics?.kind === "assembly" && pkg.mechanics.assembly.nodes.length === 6;
}

const mounts = {
  stator: ["定子", ""], windings: ["三相绕组", "winding_slot"], pm_rotor: ["永磁转子", "rotor_bore"],
  bearing: ["轴承端盖", "bearing_seat"], hall: ["霍尔传感器", "hall_slot"], esc: ["换相驱动板", "esc_pad"],
} satisfies Record<MotorAtomRole, [string, string]>;

export function buildDriveMotor(project: TwinWorkspace, draft: TwinWorkspace, assembly: MechanicalAssembly,
  input: { model: string; qInductanceH: number }) {
  const model = input.model.trim();
  if (!model) throw new Error("请填写电机型号。");
  if (!Number.isFinite(input.qInductanceH) || input.qInductanceH <= 0) throw new Error("q 轴电感必须为正有限值。");
  const { motorPackage, analysis: a } = encapsulateMotorAsDevicePackage(draft, assembly, { model });
  if (motorPackage.mechanics?.kind !== "assembly") throw new Error("需要已封装的电机装配。");
  const inner = motorPackage.mechanics.assembly;
  const catalog = new Map(draft.packages.map(p => [packageKey(p), p]));
  const paths = a.partPathsByRole;
  const atoms = {} as Record<MotorAtomRole, DevicePackage>;
  for (const role of Object.keys(mounts) as MotorAtomRole[]) {
    const [label, mount] = mounts[role];
    const node = inner.nodes.find(n => n.id === paths[role][0]);
    const part = node && catalog.get(node.packageKey);
    if (paths[role].length !== 1 || !node || part?.mechanics?.kind !== "part") throw new Error(`进给电机需要且只能安装一个${label}。`);
    if (role !== "pm_rotor" && part.mechanics.joint.type !== "fixed") throw new Error(`${label}应为固定件。`);
    if (mount ? node.parent?.node !== paths.stator[0] || node.parent.mount !== mount : node.parent) {
      throw new Error(`请将${label}安装在${mount ? "定子的 " + mount : "基准位置"}。`);
    }
    atoms[role] = part;
  }
  if (inner.nodes.length !== 6 || !a.operational || inner.output.mount !== "shaft_tip") {
    throw new Error("进给电机需要六个独立零件和可旋转的转子输出轴，请检查装配。");
  }
  const core = atoms.stator.primitive, winding = atoms.windings.primitive;
  const rotor = atoms.pm_rotor.primitive, bearing = atoms.bearing.primitive;
  if (core?.shape !== "tube" || winding?.shape !== "tube" || rotor?.shape !== "cylinder" || bearing?.shape !== "bearing_pillow" ||
      atoms.hall.primitive?.shape !== "box" || atoms.esc.primitive?.shape !== "plate") {
    throw new Error("请检查六个电机零件的几何形状。");
  }
  const axis = ["x", "y", "z"].indexOf(core.axis);
  const solved = solveArticulatedAssembly(draft, inner);
  const frames = new Map(solved.nodes.map(n => [n.id, n.assembledMatrix]));
  const toStator = frames.get(paths.stator[0])!.clone().invert();
  let startMm = -core.lengthMm / 2, endMm = core.lengthMm / 2;
  for (const [role, spec] of [["pm_rotor", rotor], ["windings", winding], ["bearing", bearing]] as const) {
    const pose = toStator.clone().multiply(frames.get(paths[role][0])!);
    const center = pose.elements.slice(12, 15);
    const direction = pose.elements.slice(axis * 4, axis * 4 + 3);
    if (spec.axis !== core.axis || center.some((mm, i) => i !== axis && Math.abs(mm) > 1e-6) ||
        direction.some((v, i) => i !== axis && Math.abs(v) > 1e-6) || a.rotorJointAxis?.some((v, i) => i !== axis && v !== 0)) {
      throw new Error(`请将${mounts[role][0]}与定子同轴安装，检查转轴方向和安装偏移。`);
    }
    if (role !== "bearing") {
      startMm = Math.max(startMm, center[axis] - spec.lengthMm / 2);
      endMm = Math.min(endMm, center[axis] + spec.lengthMm / 2);
    }
  }
  // 沿用 motor-from-zero 的绕组有效长度估算系数，假设仅三件共同覆盖的绕组段参与磁通计算。
  const requiredMm = Math.min(core.lengthMm, rotor.lengthMm, winding.lengthMm * 1.25) / 1.25;
  const overlapMm = Math.max(0, endMm - startMm);
  if (overlapMm + 1e-6 < requiredMm) {
    throw new Error(`定子、绕组和转子的轴向重叠仅 ${overlapMm.toFixed(2)} mm，额定模型至少需要 ${requiredMm.toFixed(2)} mm。请复位安装偏移或调整零件长度。`);
  }
  const boreMm = 2 * Math.min(core.innerRadiusMm, winding.innerRadiusMm);
  if (boreMm <= 2 * rotor.radiusMm) throw new Error("转子与定子绕组之间需要正气隙。");
  const mass = atoms.pm_rotor.parameters?.massKg;
  if (!mass || mass.status === "pending" || mass.unit !== "kg" || typeof mass.value !== "number" || mass.value <= 0) {
    throw new Error("缺少可用的转子质量（kg）。");
  }
  const inertia = mass.value * (rotor.radiusMm / 1000) ** 2 / 2;
  const flux = DQ_SCALE * a.ktNmPerA / (a.polePairs * MOTOR_TURNS_PER_PHASE * MOTOR_WINDING_FACTOR);
  const damping = a.ktNmPerA * a.ratedCurrentA * a.frictionLossFactor / (a.electricalRatedRpm * Math.PI / 30);
  const rating = (label: string, value: number, unit: string) => ({ label, value, unit });
  const poles = rating("极对数", a.polePairs, "1");
  const ratings = {
    stator: {
      phaseResistanceOhm: rating("绕组等效相阻", a.phaseResistanceOhm, "Ohm"),
      qInductanceH: rating("q 轴电感（试算输入）", input.qInductanceH, "H"),
      windingTurns: rating("每相匝数", MOTOR_TURNS_PER_PHASE, "1"),
      windingFactor: rating("绕组系数", MOTOR_WINDING_FACTOR, "1"),
      windingCurrentLimitA: rating("等效峰值 q 轴电流", a.peakCurrentA * DQ_SCALE, "A"),
      polePairs: poles, statorBoreMm: rating("绕组内有效直径", boreMm, "mm"),
    },
    rotor: {
      rotorFluxWb: rating("等效每极磁通", flux, "Wb"),
      rotorInertiaKgM2: rating("实心圆柱等效惯量", inertia, "kg.m2"),
      polePairs: poles, rotorDiameterMm: rating("转子直径", 2 * rotor.radiusMm, "mm"),
      bearingSeatMm: rating("假设轴颈与端盖内径匹配", bearing.boreDiameterMm, "mm"),
    },
    bearing: {
      boreMm: rating("端盖内径", bearing.boreDiameterMm, "mm"),
      bearingViscousNmS: rating("额定点等效阻尼", damping, "N.m.s/rad"),
    },
  };
  const physics = (kind: keyof typeof library.components) => ({
    kind, fit: DRIVE_MOTOR_FIT, modelRef: { id: library.components[kind].id, version: library.version },
  });
  let workspace = project;
  for (const node of inner.nodes) {
    const part = catalog.get(node.packageKey)!;
    const role = node.id === paths.stator[0] ? "stator" : node.id === paths.pm_rotor[0] ? "rotor" :
      node.id === paths.bearing[0] ? "bearing" : undefined;
    const candidate = parseDevicePackage({
      ...part, revision: part.revision.slice(0, 150) + "-Q",
      composition: { kind: "leaf", note: `原装配零件修订 ${node.packageKey}`, ratings: role && ratings[role] },
      ...(role && { motorPhysics: physics(role) }),
    });
    const installed = pickUniqueRevision(workspace.packages, candidate);
    workspace = installPackage(workspace, installed);
    node.packageKey = packageKey(installed);
  }
  const motor = pickUniqueRevision(workspace.packages, parseDevicePackage({
    ...motorPackage, revision: "D1",
    source: { ...motorPackage.source, excerpt: `六件自造电机，按 1.5 Uq Iq = UI 等效，Uq、Iq 均乘 √(2/3)。相阻取绕组几何，q 轴电感为试算输入。转子按实心圆柱估算惯量，假设轴颈与端盖内径匹配，按 ${a.electricalRatedRpm} rpm 额定点折算轴承阻尼。仅用于仿真。` },
    motorPhysics: { ...physics("motor"), statorPath: paths.stator, rotorPath: paths.pm_rotor, bearingPath: paths.bearing },
    parameters: {
      ...motorPackage.parameters,
      ratedCurrentA: { status: "derived", value: a.ratedCurrentA, unit: "A", label: "等效额定电流" },
      peakCurrentA: { status: "derived", value: a.peakCurrentA, unit: "A", label: "等效峰值电流" },
    },
  }));
  workspace = installPackage(workspace, motor);
  const motorKey = packageKey(motor);
  resolveServoMotor(workspace, motorKey);
  return { workspace, motorKey };
}
