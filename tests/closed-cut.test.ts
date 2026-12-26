import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureMachining } from "../contracts/machining";
import { DEFAULT_CUT } from "../contracts/machining-spec";
import { createFeedbackCutter } from "../contracts/milo-stock";
import { compareCncLoads, contourTraceCsv, runCncContour } from "../src/lib/cnc-contour-runtime";
import { cuttingMachine } from "./cnc-cut-fixture";

const cnc = cuttingMachine();
const { workspace, layout } = configureMachining(cnc.workspace, cnc.layout, "cnc", DEFAULT_CUT);
const path = "G21 G17 G90 G94\nG0 X20 Y15 Z4\nG1 Z-1 F100\nG1 X45 Y38 F480\nG1 X20 Y42\nG0 Z5";

beforeEach(() => vi.stubGlobal("fetch", async (url: string) => {
  const file = new URL(url, "https://local.test").pathname;
  return new Response(Uint8Array.from(readFileSync(new URL("../public" + file, import.meta.url))));
}));
afterEach(() => vi.unstubAllGlobals());

describe("实际进给、切削反力和余料的逐步闭环", () => {
  it("上一刀位的实切量决定下一步移动质量，切削反力沿实际进给反向作用", async () => {
    const result = await runCncContour(workspace, layout, "cnc", path);
    const cut = result.cutting!;
    expect(cut.path.length).toBe(result.plan.timesS.length);
    expect(cut.history.length).toBe(4 * cut.path.length);
    const stock = createFeedbackCutter(cut.geometry);
    let volume = 0, massError = 0, positiveWork = 0;
    const max = [0, 0, 0];
    for (const [i, point] of cut.path.entries()) {
      if (i) volume += stock.sweep(cut.path[i - 1].actualMm, point.actualMm);
      const m = cut.history[i * 4 + 3];
      massError = Math.max(massError, Math.abs(m - volume * cut.stock.material.densityKgMm3));
      for (let k = 0; k < 3; k++) max[k] = Math.max(max[k], Math.abs(cut.history[4 * i + k]));
    }
    for (const [i, sample] of result.samples.entries()) {
      const input = cut.samples[i];
      positiveWork = Math.max(positiveWork, input.forceN.reduce((sum, f, k) => sum + f * sample.actualVelocityMmS[k], 0));
      if (sample.actualMm[2] >= 0) expect(input.forceN).toEqual([0, 0, 0]);
      expect(input.yMovingMassKg - input.stockMassKg).toBeCloseTo(cnc.movingMassKg[1], 11);
      expect(sample.axisCurrentA?.every(Number.isFinite)).toBe(true);
      expect(sample.axisTorqueNm?.every(Number.isFinite)).toBe(true);
    }
    expect(max.every(n => n > 0.01)).toBe(true);
    expect(positiveWork).toBe(0);
    expect(massError).toBeLessThan(1e-13);
    expect(cut.record!.heightsMm).toEqual(Array.from(stock.heights));
    expect(cut.samples.at(-1)!.stockMassKg).toBeCloseTo(cut.massKg, 12);
    expect(cut.samples.at(-1)!.yMovingMassKg).toBeCloseTo(cnc.movingMassKg[1] + cut.massKg, 12);
    expect(cut.accuracy.rmsMm).toBeGreaterThan(0);
    expect(contourTraceCsv(result)).toContain("x_force_N,y_force_N,z_force_N,stock_mass_kg,y_moving_mass_kg,x_current_A");
  }, 20000);

  it("同机同程序分离减重与反力，载荷响应改变最终网格，不改原始指令或工序", async () => {
    const before = JSON.stringify(workspace);
    const result = await runCncContour(workspace, layout, "cnc", path);
    const contrast = await compareCncLoads(result);
    expect(contrast.mass.positionMm[1]).toBeGreaterThan(1e-8);
    expect(contrast.mass.currentA[1]).toBeGreaterThan(1e-9);
    for (const k of [0, 2]) expect(contrast.mass.positionMm[k]).toBe(0);
    for (const k of [0, 1, 2]) {
      expect(contrast.force.positionMm[k]).toBeGreaterThan(1e-3);
      expect(contrast.force.currentA[k]).toBeGreaterThan(1e-4);
      expect(contrast.force.torqueNm[k]).toBeGreaterThan(1e-6);
    }
    expect(contrast.fixed.removedVolumeMm3).not.toBeCloseTo(result.cutting!.removedVolumeMm3, 3);
    expect(JSON.stringify(workspace)).toEqual(before);
  }, 30000);

  it("未接触时反力、去料和减重都是零，和旧轴的轨迹一致", async () => {
    const result = await runCncContour(workspace, layout, "cnc", "G0 X5 Y5 Z4");
    expect(result.cutting!.history.every(n => n === 0)).toBe(true);
    const contrast = await compareCncLoads(result);
    expect(contrast.force.positionMm).toEqual([0, 0, 0]);
    expect(contrast.mass.currentA).toEqual([0, 0, 0]);
    expect(result.cutting!.record).toBeUndefined();
  });
});
