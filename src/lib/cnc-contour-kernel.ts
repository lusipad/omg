import { sampleContourCommand, type ContourPlan } from "@contracts/contour-plan";
import { createCuttingProcess, type CouplingMode, type CuttingInput } from "@contracts/cutting-process";
import type { MiloMoveMode, MiloVec3 } from "@contracts/milo-motion";
import type { MotorAxisParameters } from "@contracts/motor-assembly";
import { motorSubsteps } from "@contracts/motor-integration.mjs";
import manifest from "../../public/modelica/runtime/contour-axis.json";
import loaded from "../../public/modelica/runtime/cut-feed-axis.json";

export interface CncContourSample {
  timeS: number; line: number | null; mode: MiloMoveMode | null;
  commandMm: MiloVec3; actualMm: MiloVec3; commandVelocityMmS: MiloVec3; actualVelocityMmS: MiloVec3;
  followingErrorMm: MiloVec3; errorMm: number;
  axisCurrentA: MiloVec3; axisTorqueNm: MiloVec3;
}
export interface ContourNumerics {
  samples: CncContourSample[]; programEndS: number; endS: number;
  maxErrorMm: number; maxErrorTimeS: number; maxAxisErrorMm: MiloVec3; rmsErrorMm: number;
  cutting?: ReturnType<ReturnType<typeof createCuttingProcess>["finish"]>;
}
interface TrackingAxis extends WebAssembly.Exports {
  reset(...parameters: number[]): void;
  stepReference(seconds: number, fromMm: number, toMm: number): void;
  stepLoaded(seconds: number, fromMm: number, toMm: number, forceN: number, removedMassKg: number): void;
  positionMm(): number; velocityMmS(): number;
  currentA(): number; motorTorqueNm(): number;
}
const xyz = (value: (i: number) => number): MiloVec3 => [value(0), value(1), value(2)];

/** Each installation owns its winding current and rotor states for the entire program, including the final hold. */
export function integrateContour(parameters: readonly MotorAxisParameters[], contour: ContourPlan,
  module: WebAssembly.Module, signal?: AbortSignal, input?: CuttingInput, mode: CouplingMode = "coupled"): ContourNumerics {
  if (parameters.length !== 3) throw new Error("联动加工需要三个独立的实际电机安装位。");
  signal?.throwIfAborted();
  const artifact = input ? loaded : manifest;
  const baseS = artifact.integrator.stepUs / 1e6;
  const process = input && createCuttingProcess(input, contour.timesS.length, parameters[1].tableMassKg, mode);
  const axes = parameters.map((p, k) => {
    const model = new WebAssembly.Instance(module).exports as TrackingAxis;
    const args = artifact.parameters.map(key => p[key as keyof MotorAxisParameters]);
    if (!args.every(Number.isFinite)) throw new Error("装机输入缺少有限的物理参数。");
    if (process && !model.stepLoaded) throw new Error("切削工序需要带反力与减重输入的进给内核。");
    // 按最小可能惯量选择稳定步长。实际积分始终使用当前剩余质量。
    const minimum = process && k === 1 ? { ...p, tableMassKg: p.tableMassKg - process.blankKg } : p;
    if (!(minimum.tableMassKg > 0)) throw new Error("工件初始质量须已计入 Y 轴移动质量。");
    const substeps = motorSubsteps(minimum, artifact.integrator.stepUs);
    model.reset(...args);
    return { model, substeps };
  });
  const { timesS, referenceMm, initialWorkMm } = contour;
  const boundaries = new Set(contour.plan.segments.map(s => s.endS));
  const samples: CncContourSample[] = [], maxAxisErrorMm: MiloVec3 = [0, 0, 0];
  let squaredIntegral = 0, maxErrorMm = 0, maxErrorTimeS = 0, lastGrid = -1;
  for (let i = 0; i < timesS.length; i++) {
    const t = timesS[i], row = 3 * i;
    if (i) {
      const dt = t - timesS[i - 1], ticks = Math.max(1, Math.ceil(dt / baseS - 1e-8));
      for (let k = 0; k < 3; k++) {
        const { model, substeps } = axes[k], n = ticks * substeps, h = dt / n;
        const prev = referenceMm[row - 3 + k] - initialWorkMm[k], next = referenceMm[row + k] - initialWorkMm[k];
        const change = next - prev;
        const at = 4 * (i - 1);
        const forceN = process ? process.history[at + k] : 0;
        const removedKg = process && k === 1 ? process.history[at + 3] : 0;
        let from = prev;
        for (let j = 1; j <= n; j++) {
          const to = j === n ? next : prev + change * j / n;
          if (process) model.stepLoaded(h, from, to, forceN, removedKg);
          else model.stepReference(h, from, to);
          from = to;
        }
      }
    }
    if (i % 128 === 0) signal?.throwIfAborted();
    const grid = Math.round(t * 100);
    const onGrid = Math.abs(t - grid / 100) <= 1e-12 && grid !== lastGrid;
    const observe = onGrid || boundaries.has(t) || t === contour.programEndS || i === timesS.length - 1;
    if (!observe && !process) continue;
    if (onGrid) lastGrid = grid;
    const command = sampleContourCommand(contour, t);
    const commandMm = xyz(k => referenceMm[row + k]);
    const actualMm = xyz(k => initialWorkMm[k] + axes[k].model.positionMm());
    const actualVelocityMmS = xyz(k => axes[k].model.velocityMmS());
    const followingErrorMm = xyz(k => actualMm[k] - commandMm[k]), errorMm = Math.hypot(...followingErrorMm);
    if (!Number.isFinite(errorMm) || !actualVelocityMmS.every(Number.isFinite)) throw new Error(`三轴积分在 ${t.toFixed(4)} s 超出数值范围，请核对装机参数及单位。`);
    process?.advance(i, { timeS: t, line: command.line, mode: command.mode, commandMm, actualMm, actualVelocityMmS }, observe);
    if (!observe) continue;
    if (errorMm > maxErrorMm) { maxErrorMm = errorMm; maxErrorTimeS = t; }
    for (let k = 0; k < 3; k++) maxAxisErrorMm[k] = Math.max(maxAxisErrorMm[k], Math.abs(followingErrorMm[k]));
    const previous = samples.at(-1);
    if (previous) squaredIntegral += 0.5 * (previous.errorMm ** 2 + errorMm ** 2) * (t - previous.timeS);
    const axisCurrentA = xyz(k => axes[k].model.currentA()), axisTorqueNm = xyz(k => axes[k].model.motorTorqueNm());
    if (!axisCurrentA.every(Number.isFinite) || !axisTorqueNm.every(Number.isFinite)) throw new Error("进给轴电机响应超出数值范围。");
    samples.push({ timeS: t, line: command.line, mode: command.mode, commandMm, actualMm, axisCurrentA, axisTorqueNm,
      commandVelocityMmS: command.velocityMmS, actualVelocityMmS, followingErrorMm, errorMm });
  }
  return { samples, programEndS: contour.programEndS, endS: contour.endS,
    maxErrorMm, maxAxisErrorMm, maxErrorTimeS, rmsErrorMm: Math.sqrt(squaredIntegral / contour.endS),
    ...(process && { cutting: process.finish() }) };
}
