import { describe, expect, it } from "vitest";
import { createCuttingSpindle } from "../contracts/cutting-spindle";
import { buildDriveMotor } from "../contracts/drive-motor";
import { buildComponent, componentSlots } from "../contracts/machine-parts";
import { CUTTING_TOOLS } from "../contracts/machining-spec";
import { motorDriveLimits, resolveServoMotor } from "../contracts/motor-assembly";
import { buildCompleteFromZeroMotorAssembly } from "../contracts/motor-from-zero";
import { resolveSpindle } from "../contracts/spindle-run";
import { emptyWorkspace } from "../contracts/twin-simulation";
import { DEFAULT_PMSM_SELECTION, resolvePmsmFeedAxis } from "../src/lib/pmsm-feed-journey";

const draft = buildCompleteFromZeroMotorAssembly();
const motor = buildDriveMotor(emptyWorkspace(), draft.workspace, draft.assembly, { model: "带载试算", qInductanceH: 0.001 });
function head(second = "", drive = motor) {
  const choices = componentSlots(drive.workspace, "spindle").map(slot => [slot.id, slot.id === "motor"
    ? drive.motorKey : slot.options[slot.id === second ? 1 : 0].key]);
  return buildComponent(drive.workspace, "spindle", Object.fromEntries(choices));
}
const base = head();
const spindle = resolveSpindle(base.workspace, base.componentKey);
const resolved = resolveServoMotor(base.workspace, spindle.motorKey), p = resolved.parameters;
const limits = motorDriveLimits(resolved.motor);
const omega = Math.PI * 3000 / 30;
const drag = spindle.dampingNmS + p.bearingCount * p.bearingViscousNmS;
const kt = 1.5 * p.polePairs * p.windingTurns * p.windingFactor * p.rotorFluxWb;
const create = (assembly = base, tool = CUTTING_TOOLS[0].inertiaKgM2) => createCuttingSpindle(assembly.workspace, assembly.componentKey, 3000, tool);

describe("主轴试切", () => {
  it("从静止预起转，切削零时刻角度归零，空载电流仅抵消支承阻力", () => {
    const run = create();
    expect(run.rampS).toBeGreaterThan(0);
    expect(run.availablePowerW).toBeCloseTo(omega * (kt * limits.driveCurrentLimitA - drag * omega), 7);
    const start = run.step(0, 0);
    expect(start).toMatchObject({ angleRad: 0, torqueNm: 0, overloaded: false });
    expect(start.rpm).toBeCloseTo(3000, 2);
    expect(start.currentA * kt).toBeCloseTo(drag * omega, 5);
    expect(run.step(0, 0)).toEqual(start);
    expect(run.step(0.01, 0).angleRad).toBeCloseTo(Math.PI, 5);
  });

  it("切入时掉速，稳态电磁转矩抵消切削与阻尼，卸载回到空载电流", () => {
    const run = create();
    const initial = run.step(0, 0), entry = run.step(0.01, 33);
    expect(entry.overloaded).toBe(false);
    expect(entry.rpm).toBeLessThan(initial.rpm);
    expect(entry.currentA).toBeGreaterThan(initial.currentA);
    expect(entry.torqueNm * entry.rpm * Math.PI / 30).toBeCloseTo(33, 8);
    const cut = run.step(0.5, 33);
    expect(cut.rpm).toBeCloseTo(3000, 2);
    expect(cut.currentA * kt).toBeCloseTo(drag * omega + 33 / omega, 6);
    const end = run.step(0.5, 0);
    expect(end.currentA).toBeCloseTo(initial.currentA, 5);
    expect(end.angleRad).toBeGreaterThan(cut.angleRad);
  });

  it("轴芯和刀具惯量只改变起转与瞬态，支承阻尼影响连续功率", () => {
    const run = create();
    const entry = run.step(0.005, 33);
    const loaded = create(head("shaft"));
    expect(loaded.rampS).toBeGreaterThan(run.rampS);
    expect(loaded.step(0.005, 33).rpm).toBeGreaterThan(entry.rpm);
    expect(loaded.availablePowerW).toBe(run.availablePowerW);
    const withTool = (diameter: number) => create(base, CUTTING_TOOLS.find(tool => tool.diameterMm === diameter)!.inertiaKgM2);
    expect(withTool(8).step(0.005, 33).rpm).toBeGreaterThan(withTool(4).step(0.005, 33).rpm);
    expect(create(head("inner")).availablePowerW).toBeLessThan(run.availablePowerW);
  });

  it("过载有标记，持续超额需求停转且不反转，零负载可再起转", () => {
    const run = create();
    const demand = 2 * run.availablePowerW;
    expect(run.step(1e-13, demand).overloaded).toBe(true);
    const stalled = run.step(0.3, demand);
    expect(stalled).toMatchObject({ rpm: 0, overloaded: true });
    expect(stalled.currentA).toBeLessThanOrEqual(limits.driveCurrentLimitA);
    expect(Number.isFinite(stalled.torqueNm)).toBe(true);
    expect(run.step(0.01, demand).angleRad).toBe(stalled.angleRad);
    expect(run.step(1, 0).rpm).toBeCloseTo(3000, 1);
  });

  it("降低母线后，反电势与绕组压降限制目标转速的持续功率", () => {
    const reduced = structuredClone(base);
    const device = resolveServoMotor(reduced.workspace, spindle.motorKey).motor;
    const bus = device.parameters!.busVoltageV;
    if (bus.status === "pending") throw new Error("无母线电压");
    bus.value = 10;
    const run = create(reduced);
    const usableA = (motorDriveLimits(device).driveVoltageLimitV - kt / 1.5 * omega) / p.phaseResistanceOhm;
    expect(usableA).toBeLessThan(limits.driveCurrentLimitA);
    expect(run.availablePowerW).toBeCloseTo((kt * usableA - drag * omega) * omega, 8);
    expect(run.step(0.01, 33).overloaded).toBe(true);
    bus.value = Infinity;
    expect(() => create(reduced)).toThrow(/参数|电压/);
  });

  it("无额定值、转速或母线不可达、非法惯量和步长均被拒绝", () => {
    const edu = head("", resolvePmsmFeedAxis(DEFAULT_PMSM_SELECTION));
    expect(() => create(edu)).toThrow(/电机|额定/);
    const low = structuredClone(base);
    const bus = resolveServoMotor(low.workspace, spindle.motorKey).motor.parameters!.busVoltageV;
    if (bus.status === "pending") throw new Error("无母线电压");
    bus.value = 4;
    expect(() => create(low)).toThrow(/电压|转速/);
    for (const rpm of [0, -1, NaN, Infinity, limits.driveSpeedLimitRpm + 1]) {
      expect(() => createCuttingSpindle(base.workspace, base.componentKey, rpm, 0)).toThrow(/转速/);
    }
    const run = create(), before = run.step(0, 0);
    for (const invalid of [-1, NaN, Infinity]) {
      expect(() => create(base, invalid)).toThrow(/惯量/);
      expect(() => run.step(invalid, 0)).toThrow(/时间|步长/);
      expect(() => run.step(0.01, invalid)).toThrow(/功率/);
    }
    expect(run.step(0, 0)).toEqual(before);
  });
});
