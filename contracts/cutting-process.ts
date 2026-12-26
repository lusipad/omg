import { startCuttingSpindle } from "./cutting-spindle";
import { compareCutSurfaces } from "./cut-accuracy";
import { machiningSpec, type MachinedRecord } from "./machining-spec";
import type { MiloMoveMode, MiloVec3 } from "./milo-motion";
import { createFeedbackCutter } from "./milo-stock";

export type CuttingInput = {
  job: Omit<MachinedRecord, "heightsMm" | "feed">;
  spindle: Parameters<typeof startCuttingSpindle>[0];
  jawThicknessMm: number;
};
export type CouplingMode = "coupled" | "mass-only" | "fixed";
type Feedback = {
  timeS: number; line: number | null; mode: MiloMoveMode | null;
  commandMm: MiloVec3; actualMm: MiloVec3; actualVelocityMmS: MiloVec3;
};
type CutSample = ReturnType<ReturnType<typeof startCuttingSpindle>["step"]> & {
  timeS: number; powerW: number; rateMm3S: number; removedVolumeMm3: number; energyJ: number;
  forceN: MiloVec3; stockMassKg: number; yMovingMassKg: number;
};

// 工件坐标中的平均阻力，Y 工作台已由坐标变换反向。系数与过零软化速度为教学假设。
export const CUT_FORCE = { planar: 0.08, axial: 0.02, speedMmS: 3 };
export function cuttingReaction(torqueNm: number, diameterMm: number, velocity: MiloVec3): MiloVec3 {
  const factor = -2000 * torqueNm / diameterMm / Math.hypot(...velocity, CUT_FORCE.speedMmS);
  return [factor * CUT_FORCE.planar * velocity[0], factor * CUT_FORCE.planar * velocity[1], factor * CUT_FORCE.axial * velocity[2]];
}

/** 每个插补结点只提交一次反馈扫掠，得到下一段的外力和减重，避免用未来刀位预估载荷。 */
export function createCuttingProcess(input: CuttingInput, knots: number, initialYKg: number, mode: CouplingMode) {
  const { job, jawThicknessMm } = input;
  const { stock, tool, geometry, rpm } = machiningSpec(job);
  const head = startCuttingSpindle(input.spindle);
  const cutter = createFeedbackCutter(geometry);
  const target = createFeedbackCutter(geometry);
  const samples: CutSample[] = [], path: { timeS: number; actualMm: MiloVec3 }[] = [];
  const history = new Float64Array(4 * knots);
  const jawTop = Math.min(stock.thicknessMm, 8) - stock.thicknessMm;
  let rapid = true, lastLine: number | null = null;
  let flow = 0, removedVolumeMm3 = 0, peakPowerW = 0, peakTimeS = 0, energyJ = 0;
  const peakForceN: MiloVec3 = [0, 0, 0];
  let previous: Feedback | undefined;
  function advance(i: number, point: Feedback, observe: boolean) {
    const prev = previous ?? point;
    previous = point;
    const { timeS, actualMm: [x, y, z] } = point;
    const dt = timeS - prev.timeS;
    if (point.line) lastLine = point.line;
    const where = `${timeS.toFixed(3)} s${lastLine ? ` · 第 ${lastLine} 行` : ""}`;
    // 纯 Z 退刀允许先前进给的反馈尾段继续切削，保持段沿用最后一次有效运动的状态。
    if (point.mode && i) {
      const [cx, cy, cz] = point.commandMm;
      const retract = cx === prev.commandMm[0] && cy === prev.commandMm[1] && cz > prev.commandMm[2];
      rapid = point.mode === "G0" && (!retract || rapid);
    }
    const dx = Math.max(-x, x - stock.widthMm, 0);
    const dy = Math.min(Math.max(-jawThicknessMm - y, y, 0),
      Math.max(stock.heightMm - y, y - stock.heightMm - jawThicknessMm, 0));
    if (z < jawTop && Math.hypot(dx, dy) < tool.diameterMm / 2) {
      throw new Error(`${where} · 刀具进入夹爪范围，请检查刀路与装夹位置。`);
    }
    if (i) target.sweep(prev.commandMm, point.commandMm);
    const volume = i ? cutter.sweep(prev.actualMm, point.actualMm) : 0;
    if (volume > 0) {
      if (rapid) {
        throw new Error(`${where} · 快移入料，请先退刀或改用进给切削。`);
      }
      if (-z >= stock.thicknessMm) throw new Error(`${where} · 刀具触及毛坯底面，请减小切深。`);
      if (-z > tool.fluteMm) throw new Error(`${where} · 切深超过有效刃长 ${tool.fluteMm} mm。`);
      removedVolumeMm3 += volume;
    }
    // 0.5 mm 格心的离散切入会产生尖峰，用 50 ms 一阶平均并按区间积分守恒。
    const tau = 0.05, previousFlow = flow;
    if (dt > 0) flow += (volume / dt - flow) * -Math.expm1(-dt / tau);
    const rateMm3S = dt > 0 ? Math.max(0, (volume + (previousFlow - flow) * tau) / dt) : 0;
    const powerW = rateMm3S * stock.material.energyJMm3;
    const spindle = head.step(dt, powerW);
    if (spindle.overloaded) {
      if (!spindle.rpm && powerW <= head.availablePowerW) throw new Error(`${where} · 主轴瞬态过载，带载停转。请调整转速或降低进给。`);
      throw new Error(`${where} · 主轴过载，切削需求 ${powerW.toFixed(2)} W，可用 ${head.availablePowerW.toFixed(2)} W。请降低进给或分层切削。`);
    }
    energyJ += powerW * dt;
    const inStock = z < 0 && Math.hypot(dx, Math.max(-y, y - stock.heightMm, 0)) < tool.diameterMm / 2;
    const forceN: MiloVec3 = mode === "coupled" && inStock && powerW > 0
      ? cuttingReaction(spindle.torqueNm, tool.diameterMm, point.actualVelocityMmS) : [0, 0, 0];
    const lostKg = removedVolumeMm3 * stock.material.densityKgMm3;
    history.set(forceN, 4 * i);
    history[4 * i + 3] = mode === "fixed" ? 0 : lostKg;
    for (let k = 0; k < 3; k++) peakForceN[k] = Math.max(peakForceN[k], Math.abs(forceN[k]));
    if (powerW > peakPowerW) { peakPowerW = powerW; peakTimeS = timeS; }
    path.push({ timeS, actualMm: point.actualMm });
    if (!observe) return;
    samples.push({ timeS, ...spindle, powerW, removedVolumeMm3, rateMm3S, energyJ, forceN,
      stockMassKg: stock.massKg - lostKg, yMovingMassKg: initialYKg - history[4 * i + 3] });
  }
  function finish() {
    const peakIndex = samples.reduce((best, s, i) =>
      Math.abs(s.timeS - peakTimeS) < Math.abs(samples[best].timeS - peakTimeS) ? i : best, 0);
    const accuracy = compareCutSurfaces(geometry, target.heights, cutter.heights);
    const massKg = (stock.volumeMm3 - removedVolumeMm3) * stock.material.densityKgMm3;
    const record: MachinedRecord | undefined = mode === "coupled" && removedVolumeMm3 > 0 ? {
      ...job, heightsMm: Array.from(cutter.heights),
      feed: { model: "GouyuanCutFeed.TrackingAxis@1.0.0", targetHeightsMm: Array.from(target.heights) },
    } : undefined;
    return { stock, tool, geometry, rpm, samples, peakPowerW, peakTimeS, peakIndex, peakForceN, rampS: head.rampS, availablePowerW: head.availablePowerW,
      removedVolumeMm3, maxDepthMm: accuracy.actualDepthMm, energyJ, massKg, record, accuracy, path, history, input };
  }
  return { advance, history, finish, blankKg: stock.massKg };
}
