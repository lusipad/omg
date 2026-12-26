import { describe, expect, it } from "vitest";
import { buildDriveMotor } from "../contracts/drive-motor";
import { buildComponent, componentSlots, resolveComponentParts } from "../contracts/machine-parts";
import { buildCompleteFromZeroMotorAssembly } from "../contracts/motor-from-zero";
import { motorSpinCsv, simulateMotorSpin } from "../contracts/motor-spin";
import { updateSandboxNode } from "../contracts/sandbox-challenges";
import { resolveSpindle, runSpindle } from "../contracts/spindle-run";
import { packageKey } from "../contracts/twin-device";
import { emptyWorkspace, parseWorkspace, type TwinWorkspace } from "../contracts/twin-simulation";
import { DEFAULT_PMSM_SELECTION, resolvePmsmFeedAxis } from "../src/lib/pmsm-feed-journey";

const draft = buildCompleteFromZeroMotorAssembly();
const motor = buildDriveMotor(emptyWorkspace(), draft.workspace, draft.assembly, { model: "主轴电机", qInductanceH: 0.001 });

function spindle({ workspace, motorKey }: { workspace: TwinWorkspace; motorKey: string }, alternative?: "shaft" | "inner") {
  const choices = Object.fromEntries(componentSlots(workspace, "spindle").map(slot =>
    [slot.id, slot.id === "motor" ? motorKey : slot.options[slot.id === alternative ? 1 : 0].key]));
  return buildComponent(workspace, "spindle", choices);
}

describe("电机直接驱动主轴", () => {
  it("增量为零复现单独试转，增加惯量延缓起转，增加轴承阻尼降低稳态转速", () => {
    const spin = (inertiaKgM2: number, dampingNmS: number) =>
      simulateMotorSpin(motor.workspace, motor.motorKey, 0.5, { inertiaKgM2, dampingNmS }).samples;
    const free = simulateMotorSpin(motor.workspace, motor.motorKey, 0.5).samples;
    expect(spin(0, 0)).toEqual(free);
    const heavy = spin(0.00001, 0);
    expect(heavy[1].speedRpm).toBeLessThan(free[1].speedRpm);
    expect(heavy[500].speedRpm).toBeCloseTo(free[500].speedRpm, 5);
    expect(spin(0.00001, 0.0002)[500].speedRpm).toBeLessThan(heavy[500].speedRpm);
  });

  it("拒绝负值和非有限的主轴负载", () => {
    for (const value of [-1, NaN, Infinity]) {
      expect(() => simulateMotorSpin(motor.workspace, motor.motorKey, 0.5, { inertiaKgM2: value, dampingNmS: 0 })).toThrow(/惯量/);
      expect(() => simulateMotorSpin(motor.workspace, motor.motorKey, 0.5, { inertiaKgM2: 0, dampingNmS: value })).toThrow(/阻尼/);
    }
  });

  it("按五个槽位计整头质量，附加惯量和阻尼不重复计入电机，保存再开可复算", () => {
    const { workspace, componentKey } = spindle(motor);
    const { shaft, collet, drawbar, bearing } = resolveComponentParts(workspace, componentKey, "spindle");
    const rotors = [shaft, collet, drawbar];
    const massKg = 0.171 + [...rotors, bearing, bearing].reduce((m, p) => m + p.composition!.ratings!.massKg.value, 0);
    const inertiaKgM2 = rotors.reduce((j, p) => j + p.composition!.ratings!.inertiaKgM2.value, 0);
    const dampingNmS = 2 * bearing.composition!.ratings!.dampingNmS.value;
    const result = runSpindle(parseWorkspace(JSON.parse(JSON.stringify(workspace))), componentKey);
    expect(result).toMatchObject({ motorKey: motor.motorKey, voltageV: 0.5, motorMassAssumed: false });
    expect(result.motorMassKg).toBeCloseTo(0.171, 10);
    expect(result.massKg).toBeCloseTo(massKg, 10);
    expect(result.inertiaKgM2).toBeCloseTo(inertiaKgM2, 12);
    expect(result.dampingNmS).toBeCloseTo(dampingNmS, 12);
    const expected = simulateMotorSpin(workspace, motor.motorKey, 0.5, { inertiaKgM2, dampingNmS });
    expect(result.samples).toEqual(expected.samples);
    expect(runSpindle(workspace, componentKey, -0.5).samples[5].speedRpm).toBeCloseTo(-result.samples[5].speedRpm, 10);
    expect(motorSpinCsv(result.samples).split("\r\n")).toHaveLength(502);
  });

  it("缺少质量时只有教学选件电机可用显式假设", () => {
    const edu = spindle(resolvePmsmFeedAxis(DEFAULT_PMSM_SELECTION));
    expect(resolveSpindle(edu.workspace, edu.componentKey)).toMatchObject({ motorMassKg: 0.4, motorMassAssumed: true });
    const { workspace, componentKey } = spindle(motor);
    const broken = structuredClone(workspace);
    const stator = broken.packages.find(p => p.motorPhysics?.kind === "stator")!;
    delete stator.parameters!.massKg;
    expect(() => resolveSpindle(broken, componentKey)).toThrow(/质量/);
  });

  it("只给固定定子增加 100 g，整头移动质量变化，空载起转曲线保持不变", () => {
    const first = spindle(motor);
    const stator = draft.assembly.nodes.find(node => node.id.includes("stator"))!;
    const heavy = updateSandboxNode(draft.workspace, draft.assembly, stator.id, { massKg: 0.142 });
    const second = spindle(buildDriveMotor(first.workspace, heavy.workspace, heavy.assembly, { model: "主轴电机", qInductanceH: 0.001 }));
    const a = runSpindle(second.workspace, first.componentKey);
    const b = runSpindle(second.workspace, second.componentKey);
    expect(a.motorKey).not.toBe(b.motorKey);
    expect(b.massKg - a.massKg).toBeCloseTo(0.1, 10);
    expect(b.samples).toEqual(a.samples);
  });

  it("替换轴芯或支承内圈分别影响惯量和阻尼，原装配可独立复算", () => {
    const original = spindle(motor);
    const heavy = spindle({ workspace: original.workspace, motorKey: motor.motorKey }, "shaft");
    const damped = spindle({ workspace: heavy.workspace, motorKey: motor.motorKey }, "inner");
    const a = runSpindle(damped.workspace, original.componentKey);
    const b = runSpindle(damped.workspace, heavy.componentKey);
    const c = runSpindle(damped.workspace, damped.componentKey);
    expect(a.massKg).toBeCloseTo(0.79116, 8);
    expect(b.massKg - a.massKg).toBeCloseTo(0.35, 8);
    expect(b.inertiaKgM2 - a.inertiaKgM2).toBeCloseTo(0.35 * 0.012 ** 2 / 2, 12);
    expect(b.dampingNmS).toBe(a.dampingNmS);
    expect(b.samples[5].speedRpm).toBeLessThan(a.samples[5].speedRpm);
    expect(c.inertiaKgM2).toBe(a.inertiaKgM2);
    expect(c.massKg).toBe(a.massKg);
    expect(c.dampingNmS).toBeCloseTo(0.00016, 10);
    expect(c.samples[500].speedRpm).toBeLessThan(a.samples[500].speedRpm);
  });

  it("缺少主轴部件、装错槽位、支承用量或惯量单位不对时拒绝运行", () => {
    const { workspace, componentKey } = spindle(motor);
    const { shaft, collet } = resolveComponentParts(workspace, componentKey, "spindle");
    const partial = { ...workspace, packages: workspace.packages.filter(p => packageKey(p) !== packageKey(shaft)) };
    expect(() => runSpindle(partial, componentKey)).toThrow(/缺少/);
    const badMount = structuredClone(workspace);
    const root = badMount.packages.find(p => packageKey(p) === componentKey)!.composition!;
    if (root.kind !== "assembly") throw new Error("需要主轴总成");
    root.parts.find(p => p.id === "shaft")!.packageKey = packageKey(collet);
    expect(() => runSpindle(badMount, componentKey)).toThrow(/不匹配/);
    root.parts.find(p => p.id === "shaft")!.packageKey = packageKey(shaft);
    root.parts.find(p => p.id === "bearing")!.quantity = 1;
    expect(() => runSpindle(badMount, componentKey)).toThrow(/支承/);
    const wrong = structuredClone(workspace);
    wrong.packages.find(p => packageKey(p) === packageKey(shaft))!.composition!.ratings!.inertiaKgM2.unit = "kg";
    expect(() => runSpindle(wrong, componentKey)).toThrow(/inertiaKgM2/);
  });
});
