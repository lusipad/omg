import { describe, expect, it } from "vitest";
import { buildDriveMotor } from "../contracts/drive-motor";
import { buildCompleteFromZeroMotorAssembly } from "../contracts/motor-from-zero";
import { simulateMotorSpin } from "../contracts/motor-spin";
import { emptyWorkspace } from "../contracts/twin-simulation";
import { DEFAULT_PMSM_SELECTION, resolvePmsmFeedAxis } from "../src/lib/pmsm-feed-journey";

const { workspace, motorKey } = resolvePmsmFeedAxis(DEFAULT_PMSM_SELECTION);

describe("按电机修订空载试转", () => {
  it("从六件装配生成电机修订，电感影响起转但不改变稳态转速", () => {
    const draft = buildCompleteFromZeroMotorAssembly();
    const first = buildDriveMotor(emptyWorkspace(), draft.workspace, draft.assembly, { model: "自制", qInductanceH: 0.001 });
    const next = buildDriveMotor(first.workspace, draft.workspace, draft.assembly, { model: "自制", qInductanceH: 0.002 });
    const a = simulateMotorSpin(next.workspace, first.motorKey, 0.5).samples;
    const b = simulateMotorSpin(next.workspace, next.motorKey, 0.5).samples;
    expect(a[1].currentA).toBeGreaterThan(b[1].currentA);
    expect(a[500].speedRpm).toBeCloseTo(b[500].speedRpm, 6);
    expect(a[500].speedRpm).toBeGreaterThan(0);
  });

  it("从静止起转，电流和转速符合 q 轴阶跃解，稳态转矩抵消两只轴承的阻力", () => {
    const { samples } = simulateMotorSpin(workspace, motorKey, 0.5);
    expect(samples).toHaveLength(501);
    expect(samples[0]).toEqual({ timeMs: 0, angleDeg: 0, speedRpm: 0, currentA: 0, motorTorqueNm: 0 });
    // 标准件消去电流后 ω'' + 512ω' + 157875ω = 843750，取其欠阻尼解析解。
    expect(samples[5].speedRpm).toBeCloseTo(38.367538596, 6);
    expect(samples[5].currentA).toBeCloseTo(0.121363805, 8);
    expect(samples[5].angleDeg).toBeCloseTo(0.504683615, 7);
    const end = samples[500], omega = end.speedRpm * Math.PI / 30;
    expect(end.timeMs).toBe(500);
    expect(2 * end.currentA + 0.09 * omega).toBeCloseTo(0.5, 10);
    expect(end.motorTorqueNm).toBeCloseTo(0.135 * end.currentA, 10);
    expect(end.motorTorqueNm).toBeCloseTo(2 * 0.00012 * omega, 10);
  });

  it("反向工况逐帧对称，零电压保持静止", () => {
    const forward = simulateMotorSpin(workspace, motorKey, 0.5).samples;
    const reverse = simulateMotorSpin(workspace, motorKey, -0.5).samples;
    const zero = simulateMotorSpin(workspace, motorKey, 0).samples;
    for (const key of ["speedRpm", "currentA", "angleDeg", "motorTorqueNm"] as const) {
      expect(reverse.every((sample, i) => sample[key] === -forward[i][key])).toBe(true);
      expect(zero.every(sample => sample[key] === 0)).toBe(true);
    }
  });

  it("同一库内换重转子改变起转曲线，原修订仍可独立复算", () => {
    const heavy = resolvePmsmFeedAxis({ ...DEFAULT_PMSM_SELECTION, rotor: "R40-HI" }, 10, workspace);
    const changed = simulateMotorSpin(heavy.workspace, heavy.motorKey, 0.5).samples;
    const base = simulateMotorSpin(heavy.workspace, motorKey, 0.5).samples;
    expect(changed[5].speedRpm).toBeLessThan(base[5].speedRpm);
    expect(changed[500].speedRpm).toBeCloseTo(base[500].speedRpm, 7);
    expect(base).toEqual(simulateMotorSpin(workspace, motorKey, 0.5).samples);
  });

  it("拒绝缺失修订、非法电压、瞬态超限与不可积分的极小电感", () => {
    expect(() => simulateMotorSpin(workspace, "缺失修订", 0.5)).toThrow(/电机修订/);
    expect(() => simulateMotorSpin(workspace, motorKey, NaN)).toThrow(/电压/);
    for (const voltage of [-20, 20]) expect(() => simulateMotorSpin(workspace, motorKey, voltage)).toThrow(/绕组.*限/);
    const stiff = structuredClone(workspace);
    stiff.packages.find(p => p.model === "S40-STD")!.composition!.ratings!.qInductanceH.value = 1e-12;
    expect(() => simulateMotorSpin(stiff, motorKey, 0.5)).toThrow(/步长/);
  });
});
