import { DRIVE_MOTOR_FIT, motorDriveLimits, resolveServoMotor } from "./motor-assembly";
import { resolveSpindle } from "./spindle-run";
import type { TwinWorkspace } from "./twin-simulation";

/** 正转直驱、无弱磁。功率是刀具端机械需求，转角以预起转完成时为零。 */
export function cuttingSpindleParameters(workspace: TwinWorkspace, spindleKey: string, targetRpm: number, toolInertiaKgM2: number) {
  const head = resolveSpindle(workspace, spindleKey);
  const { motor, parameters: p } = resolveServoMotor(workspace, head.motorKey);
  if (motor.motorPhysics?.fit !== DRIVE_MOTOR_FIT) throw new Error("带载主轴需要有额定参数的六件自造电机。");
  const drive = motorDriveLimits(motor);
  if (!Object.values(drive).every(Number.isFinite)) throw new Error("请核对主轴电机的额定参数。");
  if (!Number.isFinite(targetRpm) || targetRpm <= 0 || targetRpm > drive.driveSpeedLimitRpm) {
    throw new Error(`主轴目标转速应大于 0 且不超过电机额定转速 ${drive.driveSpeedLimitRpm} rpm。`);
  }
  const inertia = p.rotorInertiaKgM2 + head.inertiaKgM2 + toolInertiaKgM2;
  if (!Number.isFinite(inertia) || toolInertiaKgM2 < 0) throw new Error("请核对刀具转动惯量（kg·m²）。");
  const drag = p.bearingCount * p.bearingViscousNmS + head.dampingNmS;
  const target = targetRpm * Math.PI / 30;
  const ke = p.polePairs * p.windingTurns * p.windingFactor * p.rotorFluxWb;
  const kt = 1.5 * ke;
  const resistance = p.phaseResistanceOhm, electricalS = p.qInductanceH / resistance;
  if (!(electricalS > 0) || !Number.isFinite(electricalS)) throw new Error("请核对绕组电气参数。");
  const maxA = Math.min(p.windingCurrentLimitA, drive.driveCurrentLimitA);
  const maxV = drive.driveVoltageLimitV;
  const usableA = Math.min(maxA, (maxV - ke * target) / resistance);
  const availablePowerW = (kt * usableA - drag * target) * target;
  if (!(availablePowerW > 0) || !Number.isFinite(availablePowerW)) {
    throw new Error("当前电压、电流和支承阻力下无法达到目标转速。");
  }

  return { inertia, drag, target, ke, kt, resistance, electricalS, maxA, maxV, availablePowerW };
}

export function createCuttingSpindle(workspace: TwinWorkspace, spindleKey: string, targetRpm: number, toolInertiaKgM2: number) {
  return startCuttingSpindle(cuttingSpindleParameters(workspace, spindleKey, targetRpm, toolInertiaKgM2));
}

export function startCuttingSpindle(parameters: ReturnType<typeof cuttingSpindleParameters>) {
  const { inertia, drag, target, ke, kt, resistance, electricalS, maxA, maxV, availablePowerW } = parameters;
  const limitCurrent = (amps: number) => Math.min(maxA, Math.max(-maxA, amps));
  // 阻尼与负载前馈，比例调速时间常数取至少四倍绕组时间常数，且不短于 10 ms。
  const speedGain = inertia / Math.max(0.01, 4 * electricalS);
  const maxStep = 0.00025;
  let speed = 0, currentA = 0, angleRad = 0;
  function step(dtS: number, cuttingPowerW: number) {
    if (!Number.isFinite(dtS) || dtS < 0 || dtS > 10) throw new Error("主轴仿真步长应在 0 至 10 秒之间。");
    // 低于指令的 1% 后保持阻转矩，避免恒功率除以零。停转时不允许刀具反向自驱。
    const floor = 0.01 * target;
    if (!Number.isFinite(cuttingPowerW / floor) || cuttingPowerW < 0) throw new Error("请核对切削机械功率（W）。");
    const count = Math.max(1, Math.ceil(dtS / maxStep)), h = dtS / count;
    const ratio = h / electricalS, response = -Math.expm1(-ratio);
    const average = ratio < 1e-7 ? ratio / 2 : 1 - response / ratio;
    let torqueNm = cuttingPowerW / Math.max(speed, floor);
    for (let i = 0; i < count; i++) {
      const requested = (drag * speed + torqueNm + speedGain * (target - speed)) / kt;
      const emf = ke * speed;
      const voltage = Math.min(maxV, Math.max(-maxV, emf + resistance * limitCurrent(requested)));
      // 子步内反电势与电压保持不变，用 RL 解析解的平均电流计算角冲量。
      const delta = limitCurrent((voltage - emf) / resistance) - currentA;
      const net = kt * (currentA + average * delta) - drag * speed - torqueNm;
      currentA += response * delta;
      const next = Math.max(0, speed + h * net / (inertia + h * drag / 2));
      angleRad += h * (speed + next) / 2;
      speed = next;
      torqueNm = cuttingPowerW / Math.max(speed, floor);
    }
    const rpm = speed * 30 / Math.PI;
    if (![currentA, rpm, angleRad, torqueNm].every(Number.isFinite)) throw new Error("主轴试算超出数值范围，请核对装配参数。");
    return { rpm, angleRad, currentA, torqueNm, overloaded: cuttingPowerW > availablePowerW || (cuttingPowerW > 0 && speed === 0) };
  }

  let rampS = 0;
  while (Math.abs(speed - target) > target * 1e-7 || Math.abs(kt * currentA - drag * target) > kt * maxA * 1e-7) {
    if (rampS >= 5) throw new Error("主轴在 5 秒内未能稳定到目标转速，请核对刀具惯量和电机参数。");
    step(maxStep, 0);
    rampS += maxStep;
  }
  angleRad = 0;
  return { rampS, availablePowerW, step };
}
