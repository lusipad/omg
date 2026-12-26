import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mountContourMotors, resolveIndependentContourAxes, setContourProgram } from "../contracts/cnc-contour";
import { planContourProgram } from "../contracts/contour-plan";
import { getDeviceParts, rollupDeviceParts } from "../contracts/device-composition";
import { buildDriveMotor } from "../contracts/drive-motor";
import { buildFeedAxis, buildThreeAxisCnc, openDriveCnc, resolveFeedAxis } from "../contracts/drive-train";
import { inspectFactoryLayout, upsertFactoryLayout } from "../contracts/factory";
import { installMotorOnFactoryAxis } from "../contracts/motor-assembly";
import { simulateMotorSpin } from "../contracts/motor-spin";
import { buildCompleteFromZeroMotorAssembly, deriveEmergentMotorPhysics } from "../contracts/motor-from-zero";
import { updateSandboxNode } from "../contracts/sandbox-challenges";
import { packageKey } from "../contracts/twin-device";
import { emptyWorkspace, parseWorkspace } from "../contracts/twin-simulation";
import { integrateContour } from "../src/lib/cnc-contour-kernel";
import { runMotorSamples } from "../src/lib/modelica-motor-runtime";

const blank = buildCompleteFromZeroMotorAssembly();
const spec = { model: "进给电机", qInductanceH: 0.001 };
const motor = buildDriveMotor(emptyWorkspace(), blank.workspace, blank.assembly, spec);
const wasm = (name: string) => new WebAssembly.Module(readFileSync(new URL(`../public/modelica/runtime/${name}.wasm`, import.meta.url)));

describe("从零造电机 → 直线轴 → CNC", () => {
  it("恢复不完整的电机时，不能绕过缺少的绕组直接试转", () => {
    const partial = { ...motor.workspace, packages: motor.workspace.packages.filter(p => !p.model.includes("紫铜")) };
    expect(() => simulateMotorSpin(partial, motor.motorKey, 0.5)).toThrow(/缺少/);
  });

  it("专业台更换绕组修订时，轴和机床的电流限制随电机更新，保存的程序可再次打开", () => {
    const a = buildFeedAxis(motor.workspace, motor.motorKey, 5, 5);
    const first = buildThreeAxisCnc(a.workspace, { x: a.axisKey, y: a.axisKey, z: a.axisKey });
    const winding = blank.assembly.nodes.find(n => n.id.includes("windings"))!;
    const changed = updateSandboxNode(blank.workspace, blank.assembly, winding.id, { primaryLengthMm: 60 });
    const newMotor = buildDriveMotor(first.workspace, changed.workspace, changed.assembly, spec);
    const rebuilt = buildFeedAxis(newMotor.workspace, newMotor.motorKey, 5, 5);
    const target = resolveFeedAxis(rebuilt.workspace, rebuilt.axisKey, 0).parameters;
    const original = resolveFeedAxis(first.workspace, a.axisKey, 0).parameters;
    expect(target.driveCurrentLimitA).not.toBe(original.driveCurrentLimitA);
    const single = installMotorOnFactoryAxis(newMotor.workspace, first.layout, "cnc", "x", newMotor.motorKey, "CNC-MOD");
    const program = "G21 G17 G90 G94\nG1 X25 F600";
    const ws = parseWorkspace(upsertFactoryLayout(single.workspace, setContourProgram(single.layout, "cnc", program)));
    const mixed = resolveIndependentContourAxes(ws, ws.factories![0], "cnc");
    expect(mixed.axes[0].parameters).toEqual(target);
    expect(mixed.axes[1].parameters).toEqual(original);
    expect(mixed.axes[0].axis.axisPorts?.[0].driveCurrentLimitA).toBe(target.driveCurrentLimitA);
    const all = mountContourMotors(ws, ws.factories![0], "cnc", newMotor.motorKey, "ALL");
    expect(resolveIndependentContourAxes(all.workspace, all.layout, "cnc").axes.every(axis =>
      axis.parameters.driveCurrentLimitA === target.driveCurrentLimitA)).toBe(true);
    const reopened = openDriveCnc(ws, first.layout.id);
    expect(reopened.cncKey).toBe(packageKey(mixed.root));
    expect(reopened.choices.x).toBe(packageKey(mixed.axes[0].axis));
    expect(reopened.layout.resources[0].contourRun?.program).toBe(program);
    expect(reopened.workspace.factories).toHaveLength(1);
  });
  it("轴的导程、负载和电机均可追溯到本次 BOM，换导程改变实际轴端转角", async () => {
    const a = buildFeedAxis(motor.workspace, motor.motorKey, 5, 5);
    const b = buildFeedAxis(a.workspace, motor.motorKey, 10, 20);
    expect(a.axisKey).not.toBe(b.axisKey);
    const axis = resolveFeedAxis(b.workspace, a.axisKey, 10);
    const other = resolveFeedAxis(b.workspace, b.axisKey, 10);
    expect(axis.motorKey).toBe(motor.motorKey);
    expect(axis.parameters).toMatchObject({ leadMmPerRev: 5, tableMassKg: 5, bearingCount: 1 });
    expect(other.parameters).toMatchObject({ leadMmPerRev: 10, tableMassKg: 20 });
    expect(axis.sources.leadMmPerRev.path).toEqual(["screw"]);
    expect(axis.sources.tableMassKg.path).toEqual(["table"]);
    const module = wasm("motor-axis");
    const [r1, r2] = await Promise.all([runMotorSamples(axis.parameters, module), runMotorSamples(other.parameters, module)]);
    expect(r1.settled && r2.settled).toBe(true);
    expect(r1.samples.at(-1)!.angleDeg).toBeCloseTo(720, 0);
    expect(r2.samples.at(-1)!.angleDeg).toBeCloseTo(360, 0);
    expect(() => resolveFeedAxis({ ...b.workspace, packages: b.workspace.packages.filter(p => packageKey(p) !== axis.sources.leadMmPerRev.packageKey) }, a.axisKey, 10)).toThrow(/缺少|未安装/);
    expect(() => buildFeedAxis(b.workspace, a.axisKey, 5, 5)).toThrow(/电机/);
  });

  it("同一轴装三次，整机计三台电机，另存只换 X 转子的机床后原机及 Y/Z 反馈不变", () => {
    const a = buildFeedAxis(motor.workspace, motor.motorKey, 5, 5);
    const first = buildThreeAxisCnc(a.workspace, { x: a.axisKey, y: a.axisKey, z: a.axisKey });
    expect(inspectFactoryLayout(first.workspace, first.layout)).toEqual([]);
    const rotor = deriveEmergentMotorPhysics(blank.workspace, blank.assembly).rotorNodePath!;
    const heavy = updateSandboxNode(blank.workspace, blank.assembly, rotor, { massKg: 0.07 });
    const motor2 = buildDriveMotor(first.workspace, heavy.workspace, heavy.assembly, spec);
    const b = buildFeedAxis(motor2.workspace, motor2.motorKey, 5, 5);
    const second = buildThreeAxisCnc(b.workspace, { x: b.axisKey, y: a.axisKey, z: a.axisKey });
    const ws = parseWorkspace(JSON.parse(JSON.stringify(second.workspace)));
    expect(ws.factories).toHaveLength(2);
    const [old, next] = ws.factories!.map(layout => resolveIndependentContourAxes(ws, layout, "cnc"));
    expect(old.axes.map(axis => packageKey(axis.axis))).toEqual([a.axisKey, a.axisKey, a.axisKey]);
    expect(next.axes.map(axis => axis.motorKey)).toEqual([motor2.motorKey, motor.motorKey, motor.motorKey]);
    expect(next.axes[0].sources.rotorInertiaKgM2.path).toEqual(["x", "motor", rotor]);
    const report = rollupDeviceParts(ws.packages, [{ packageKey: packageKey(next.root), quantity: 1 }]);
    expect(report.complete).toBe(true);
    expect(report.rows.find(row => row.packageKey === packageKey(next.axes[0].rotor))?.quantity).toBe("1");
    expect(report.rows.find(row => row.packageKey === packageKey(next.axes[1].rotor))?.quantity).toBe("2");
    expect(report.rows.find(row => row.packageKey === packageKey(old.axes[0].bearing))?.quantity).toBe("3");
    expect(getDeviceParts(next.root).filter(part => part.packageKey === a.axisKey)).toHaveLength(2);
    const plan = planContourProgram("G21 G17 G90 G94\nG1 X10 Y8 Z-1 F600", next.contour);
    const module = wasm("contour-axis");
    const run = (cnc: typeof next) => integrateContour(cnc.axes.map(axis => axis.parameters), plan, module).samples;
    const before = run(old), after = run(next);
    expect(after.some((s, i) => Math.abs(s.actualMm[0] - before[i].actualMm[0]) > 1e-6)).toBe(true);
    expect(after.map(s => s.actualMm.slice(1))).toEqual(before.map(s => s.actualMm.slice(1)));
    expect(buildThreeAxisCnc(ws, { x: b.axisKey, y: a.axisKey, z: a.axisKey }).workspace.factories).toHaveLength(2);
    expect(() => buildThreeAxisCnc(ws, { x: motor.motorKey, y: a.axisKey, z: a.axisKey })).toThrow(/轴/);
  });
});
