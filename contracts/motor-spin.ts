import { resolveServoMotor } from "./motor-assembly";
import type { TwinWorkspace } from "./twin-simulation";

export interface MotorSpinSample {
  timeMs: number;
  angleDeg: number;
  speedRpm: number;
  currentA: number;
  motorTorqueNm: number;
}

export function motorSpinCsv(samples: readonly MotorSpinSample[]) {
  const rows = samples.map(s => [s.timeMs, s.angleDeg, s.speedRpm, s.currentA, s.motorTorqueNm].join(","));
  return ["time_ms,angle_deg,speed_rpm,current_A,torque_Nm", ...rows].join("\r\n");
}

/** GouyuanMotor.PMServoMotor 空载 q 轴恒压阶跃，可附加同轴转动惯量和阻尼，无切削力或限流控制器。 */
export function simulateMotorSpin(workspace: TwinWorkspace, motorKey: string, voltageV: number,
  load = { inertiaKgM2: 0, dampingNmS: 0 }) {
  if (!Number.isFinite(voltageV)) throw new Error("请输入有限的 q 轴电压。");
  const { parameters: p } = resolveServoMotor(workspace, motorKey);
  const ke = p.polePairs * p.windingTurns * p.windingFactor * p.rotorFluxWb;
  const kt = 1.5 * ke;
  const drag = p.bearingCount * p.bearingViscousNmS + load.dampingNmS;
  const inertia = p.rotorInertiaKgM2 + load.inertiaKgM2;
  if (load.inertiaKgM2 < 0 || load.dampingNmS < 0 || !Number.isFinite(inertia) || !Number.isFinite(drag)) {
    throw new Error("附加转动惯量和阻尼必须为非负有限数，且合计不得超出数值范围。");
  }
  const { phaseResistanceOhm: resistance, qInductanceH: inductance } = p;

  // 每毫秒输出一帧，RK4 子步按电气、机械阻尼和机电耦合中最快的变化率选取。
  const rate = Math.max(resistance / inductance, drag / inertia, Math.sqrt(kt * ke / (inductance * inertia)));
  const steps = Math.max(1, Math.ceil(32 * rate / 1000));
  if (steps > 1024 || !Number.isFinite(steps)) throw new Error("空载试转需要更细的积分步长，请核对电感、惯量和单位。");
  const dt = 0.001 / steps;
  function slope(i: number, w: number) {
    return [(voltageV - resistance * i - ke * w) / inductance, (kt * i - drag * w) / inertia, w] as const;
  }

  const samples: MotorSpinSample[] = [];
  let current = 0, speed = 0, angle = 0;
  for (let timeMs = 0; timeMs <= 500; timeMs++) {
    for (let step = 0; timeMs > 0 && step < steps; step++) {
      const a = slope(current, speed);
      const b = slope(current + a[0] * dt / 2, speed + a[1] * dt / 2);
      const c = slope(current + b[0] * dt / 2, speed + b[1] * dt / 2);
      const d = slope(current + c[0] * dt, speed + c[1] * dt);
      current += dt * (a[0] + 2 * b[0] + 2 * c[0] + d[0]) / 6;
      speed += dt * (a[1] + 2 * b[1] + 2 * c[1] + d[1]) / 6;
      angle += dt * (a[2] + 2 * b[2] + 2 * c[2] + d[2]) / 6;
      if (Math.abs(current) > p.windingCurrentLimitA) {
        throw new Error(`试转电流超过绕组上限 ${p.windingCurrentLimitA} A，请降低 q 轴电压幅值。`);
      }
    }
    const sample = { timeMs, angleDeg: angle * 180 / Math.PI, speedRpm: speed * 30 / Math.PI,
      currentA: current, motorTorqueNm: kt * current };
    if (!Object.values(sample).every(Number.isFinite)) throw new Error("空载试转超出数值范围，请核对电机参数。");
    samples.push(sample);
  }
  return { samples };
}
