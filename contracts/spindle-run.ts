import { readRating, resolveComponentParts } from "./machine-parts";
import { DRIVE_MOTOR_FIT, resolveServoMotor } from "./motor-assembly";
import { simulateMotorSpin } from "./motor-spin";
import { packageKey, type DevicePackage } from "./twin-device";
import type { TwinWorkspace } from "./twin-simulation";

function motorMass(workspace: TwinWorkspace, motor: DevicePackage) {
  const mechanical = motor.mechanics?.kind === "assembly" ? motor.mechanics.assembly : undefined;
  if (motor.motorPhysics?.fit === DRIVE_MOTOR_FIT && mechanical?.nodes.length !== 6) {
    throw new Error("请核对主轴电机的六件装配。");
  }
  // EDU 选件库没有标注整机质量，仅作为移动负载试算，不用于推算转子惯量。
  if (!mechanical && motor.motorPhysics?.fit === "EDU-FRAME-40" && !motor.parameters?.massKg) {
    return { motorMassKg: 0.4, motorMassAssumed: true };
  }
  const catalog = new Map(workspace.packages.map(p => [packageKey(p), p]));
  const parts = mechanical ? mechanical.nodes.map(n => catalog.get(n.packageKey)!) : [motor];
  let motorMassKg = 0, motorMassAssumed = false;
  for (const part of parts) {
    const mass = part.parameters?.massKg;
    if (!mass || mass.status === "pending" || mass.unit !== "kg" || typeof mass.value !== "number" || mass.value <= 0) {
      throw new Error(`请核对主轴电机「${part.model}」的质量（kg）。`);
    }
    motorMassKg += mass.value;
    if (mass.status === "assumed") motorMassAssumed = true;
  }
  return { motorMassKg, motorMassAssumed };
}

export function resolveSpindle(workspace: TwinWorkspace, spindleKey: string) {
  const { motor, shaft, bearing, collet, drawbar } = resolveComponentParts(workspace, spindleKey, "spindle");
  const motorKey = packageKey(motor);
  resolveServoMotor(workspace, motorKey);
  const { motorMassKg, motorMassAssumed } = motorMass(workspace, motor);
  // 整头随 Z 轴移动，只有轴芯、夹头和拉杆随转子刚性同转。两只外部支承仅增加阻尼。
  const rotating = [shaft, collet, drawbar];
  const massKg = [bearing, bearing, ...rotating].reduce((sum, p) => sum + readRating(p, "massKg", "kg"), motorMassKg);
  const inertiaKgM2 = rotating.reduce((sum, p) => sum + readRating(p, "inertiaKgM2", "kg.m2"), 0);
  const dampingNmS = 2 * readRating(bearing, "dampingNmS", "N.m.s/rad");
  if (![massKg, inertiaKgM2, dampingNmS].every(Number.isFinite)) throw new Error("主轴质量、惯量或阻尼超出数值范围。");
  return { motorKey, motorMassKg, motorMassAssumed, massKg, inertiaKgM2, dampingNmS };
}

export function runSpindle(workspace: TwinWorkspace, spindleKey: string, voltageV = 0.5) {
  const spindle = resolveSpindle(workspace, spindleKey);
  const { samples } = simulateMotorSpin(workspace, spindle.motorKey, voltageV, spindle);
  return { ...spindle, voltageV, samples };
}
