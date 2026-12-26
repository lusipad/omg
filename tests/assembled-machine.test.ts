import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveIndependentContourAxes } from "../contracts/cnc-contour";
import { planContourProgram } from "../contracts/contour-plan";
import { getDeviceParts, rollupDeviceParts } from "../contracts/device-composition";
import { deriveDeviceComposition } from "../contracts/device-composition-edit";
import { upsertFactoryLayout } from "../contracts/factory";
import { DEFAULT_PMSM_SELECTION, resolvePmsmFeedAxis } from "../src/lib/pmsm-feed-journey";
import { buildDriveMotor } from "../contracts/drive-motor";
import { buildFeedAxis, buildThreeAxisCnc, openDriveCnc, resolveFeedAxis } from "../contracts/drive-train";
import { buildComponent, componentSlots, resolveGuide, type WorkshopKind } from "../contracts/machine-parts";
import { installMotorOnFactoryAxis } from "../contracts/motor-assembly";
import { buildCompleteFromZeroMotorAssembly } from "../contracts/motor-from-zero";
import { resolveSpindle } from "../contracts/spindle-run";
import { packageKey } from "../contracts/twin-device";
import { emptyWorkspace, parseWorkspace, type TwinWorkspace } from "../contracts/twin-simulation";
import { integrateContour } from "../src/lib/cnc-contour-kernel";
import { runMotorSamples } from "../src/lib/modelica-motor-runtime";

const blank = buildCompleteFromZeroMotorAssembly();
const motor = buildDriveMotor(emptyWorkspace(), blank.workspace, blank.assembly, { model: "装机测试", qInductanceH: 0.001 });
function make(ws: TwinWorkspace, kind: WorkshopKind, second: string[] = []) {
  const choices = componentSlots(ws, kind).map(slot => [slot.id, slot.options[second.includes(slot.id) ? 1 : 0].key]);
  return buildComponent(ws, kind, Object.fromEntries(choices));
}
const screw = make(motor.workspace, "screw"), guide = make(screw.workspace, "guide"), driver = make(guide.workspace, "driver");
const parts = { screw: screw.componentKey, guide: guide.componentKey, driver: driver.componentKey };
const axis = buildFeedAxis(driver.workspace, motor.motorKey, 5, 5, parts);
const axes = { x: axis.axisKey, y: axis.axisKey, z: axis.axisKey };
const program = "G21 G17 G90 G94\nG1 X25 Y12 Z-2 F600";
const wasm = (name: string) => new WebAssembly.Module(readFileSync(new URL(`../public/modelica/runtime/${name}.wasm`, import.meta.url)));

describe("自制传动、导向、驱动和主轴装回整机", () => {
  it("更换主轴保留当前机床已改的夹具和程序，不串用另一台机床的工况", () => {
    const original = buildThreeAxisCnc(axis.workspace, axes, program);
    const independent = buildThreeAxisCnc(original.workspace, axes);
    expect(independent.layout.resources[0].contourRun).toBeUndefined();
    expect(independent.layout.id).not.toBe(original.layout.id);
    const root = original.workspace.packages.find(p => packageKey(p) === original.cncKey)!;
    const edited = deriveDeviceComposition(original.workspace, original.cncKey, [], { kind: "assembly",
      parts: getDeviceParts(root).map(p => p.id === "fixture" ? { ...p, quantity: 2 } : p) }, "FIXTURE-2");
    const ws = upsertFactoryLayout(edited.workspace, { ...original.layout,
      resources: [{ ...original.layout.resources[0], packageKey: edited.rootKey }] });
    const head = make(ws, "spindle");
    const next = buildThreeAxisCnc(head.workspace, axes, program, head.componentKey, original.layout.id);
    const reopened = openDriveCnc(next.workspace, next.layout.id);
    const part = reopened.workspace.packages.find(p => packageKey(p) === reopened.cncKey)!;
    expect(getDeviceParts(part).find(p => p.id === "fixture")?.quantity).toBe(2);
    expect(reopened.layout.resources[0].contourRun?.program).toBe(program);
    expect(openDriveCnc(next.workspace, original.layout.id).cncKey).toBe(edited.rootKey);
  });

  it("教学电机的外置驱动器若被手动改过，不能把上版限流当成电机额定值", () => {
    const edu = resolvePmsmFeedAxis(DEFAULT_PMSM_SELECTION);
    const weak = make(edu.workspace, "driver", ["shunt"]);
    const strong = make(weak.workspace, "driver");
    const saved = buildFeedAxis(strong.workspace, edu.motorKey, 5, 5, { driver: weak.componentKey });
    const root = saved.workspace.packages.find(p => packageKey(p) === saved.axisKey)!;
    const changed = deriveDeviceComposition(saved.workspace, saved.axisKey, [], { kind: "assembly",
      parts: getDeviceParts(root).map(p => p.id === "driver" ? { ...p, packageKey: strong.componentKey } : p) }, "DRV-2");
    expect(() => resolveFeedAxis(changed.workspace, changed.rootKey, 10)).toThrow(/驱动器/);
    const proper = buildFeedAxis(saved.workspace, edu.motorKey, 5, 5, { driver: strong.componentKey });
    expect(resolveFeedAxis(proper.workspace, proper.axisKey, 10).parameters.driveCurrentLimitA).toBe(4);
  });
  it("自制件替换原槽位，参数回到实际修订，工作台与导轨移动件质量相加", () => {
    const resolved = resolveFeedAxis(axis.workspace, axis.axisKey, 10);
    expect(getDeviceParts(resolved.axis).map(p => p.id)).not.toContain("shoes");
    expect(getDeviceParts(resolved.axis).map(p => p.id)).not.toContain("rails");
    expect(resolved.sources.leadMmPerRev.path).toEqual(["screw", "shaft"]);
    expect(resolved.sources.currentGainOhm.path).toEqual(["driver", "controller"]);
    expect(resolved.parameters.currentGainOhm).toBe(4);
    expect(resolved.parameters.driveCurrentLimitA).toBe(5);
    expect(resolved.parameters.tableMassKg).toBeCloseTo(5 + resolveGuide(axis.workspace, parts.guide).movingMassKg, 10);
    expect(() => resolveFeedAxis(axis.workspace, axis.axisKey, -280)).toThrow(/行程/);
    expect(() => buildFeedAxis(axis.workspace, motor.motorKey, 5, 5, { guide: parts.screw })).toThrow();
  });

  it.each([["screw", ["shaft", "nut"]], ["guide", ["block", "rail"]], ["driver", ["controller", "shunt"]]] as const)(
    "更换 %s 保留旧轴，并改变真实阶跃输出", async (kind, second) => {
      const change = make(axis.workspace, kind, [...second]);
      const next = buildFeedAxis(change.workspace, motor.motorKey, 5, 5, { ...parts, [kind]: change.componentKey });
      expect(next.axisKey).not.toBe(axis.axisKey);
      const a = resolveFeedAxis(next.workspace, axis.axisKey, 10), b = resolveFeedAxis(next.workspace, next.axisKey, 10);
      const module = wasm("motor-axis");
      const [first, last] = await Promise.all([runMotorSamples(a.parameters, module), runMotorSamples(b.parameters, module)]);
      expect(last.samples.find(s => s.timeMs === 100)!.positionMm).not.toBeCloseTo(first.samples.find(s => s.timeMs === 100)!.positionMm, 6);
      if (kind === "screw") expect(b.parameters.leadMmPerRev).toBe(10);
      if (kind === "driver") expect(b.parameters.driveCurrentLimitA).toBe(1);
      if (kind === "guide") {
        const machine = buildThreeAxisCnc(next.workspace, { ...axes, x: next.axisKey });
        const bound = resolveIndependentContourAxes(machine.workspace, machine.layout, "cnc");
        expect(bound.contour.maxMm[0]).toBe(80);
        expect(() => planContourProgram("G1 X90 F600", bound.contour)).toThrow(/行程/);
      }
    });

  it("整机保存后可重开，四台电机、三套驱动器、主轴只计一次，换轴芯只影响 Z 的轨迹", () => {
    const light = make(axis.workspace, "spindle");
    const one = buildThreeAxisCnc(light.workspace, axes, program, light.componentKey);
    const heavy = make(one.workspace, "spindle", ["shaft"]);
    const two = buildThreeAxisCnc(heavy.workspace, axes, program, heavy.componentKey);
    const project = parseWorkspace(JSON.parse(JSON.stringify(two.workspace)));
    expect(project.factories).toHaveLength(2);
    expect(openDriveCnc(project, two.layout.id).spindleKey).toBe(heavy.componentKey);
    const [a, b] = [one, two].map(machine => resolveIndependentContourAxes(project, machine.layout, "cnc"));
    expect(b.axes[2].parameters.tableMassKg - a.axes[2].parameters.tableMassKg).toBeCloseTo(0.35, 10);
    expect(b.axes[2].parameters.tableMassKg - b.axes[0].parameters.tableMassKg).toBeCloseTo(resolveSpindle(project, heavy.componentKey).massKg, 10);
    expect(b.axes[2].sources.leadMmPerRev.path).toEqual(["z", "screw", "shaft"]);
    const report = rollupDeviceParts(project.packages, [{ packageKey: two.cncKey, quantity: 1 }]);
    expect(report.complete).toBe(true);
    expect(report.rows.find(row => row.packageKey === packageKey(a.axes[0].rotor))?.quantity).toBe("4");
    const count = (model: string) => report.rows.find(row => JSON.parse(row.packageKey)[1] === model)?.quantity;
    expect(count("采样电阻 · 20 mΩ")).toBe("3");
    expect(count("导轨 · 350 mm")).toBe("6");
    expect(count("导轨钢球 · 3 mm")).toBe("192");
    expect(count("主轴钢球 · 4 mm")).toBe("16");
    const mod = wasm("contour-axis");
    const [before, after] = [a, b].map(bound => integrateContour(bound.axes.map(x => x.parameters), planContourProgram(program, bound.contour), mod).samples);
    expect(before.map(s => s.actualMm.slice(0, 2))).toEqual(after.map(s => s.actualMm.slice(0, 2)));
    expect(before.some((s, i) => Math.abs(s.actualMm[2] - after[i].actualMm[2]) > 1e-7)).toBe(true);
    const partial = { ...project, packages: project.packages.filter(pkg => packageKey(pkg) !== heavy.componentKey) };
    expect(() => openDriveCnc(partial, two.layout.id)).toThrow(/缺少/);
    const changedMotor = buildDriveMotor(project, blank.workspace, blank.assembly, { model: "装机测试", qInductanceH: 0.002 });
    const swapped = installMotorOnFactoryAxis(changedMotor.workspace, two.layout, "cnc", "x", changedMotor.motorKey, "X2");
    expect(resolveIndependentContourAxes(swapped.workspace, swapped.layout, "cnc").axes[0].parameters.driveCurrentLimitA).toBe(5);
  });
});
