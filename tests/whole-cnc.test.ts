import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveContourAxes, resolveIndependentContourAxes, setContourProgram } from "../contracts/cnc-contour";
import { resolveFrame, resolveFixture, resolveControl, fixtureTrial } from "../contracts/cnc-hardware";
import { planContourProgram } from "../contracts/contour-plan";
import { getDeviceParts, rollupDeviceParts } from "../contracts/device-composition";
import { deriveDeviceComposition } from "../contracts/device-composition-edit";
import { buildDriveMotor } from "../contracts/drive-motor";
import { buildFeedAxis, buildThreeAxisCnc, draftCncParts, feedAxisParts, isBuiltAxis, openDriveCnc, requireBuiltCnc } from "../contracts/drive-train";
import { upsertFactoryLayout } from "../contracts/factory";
import { buildComponent, componentSlots, type WorkshopKind } from "../contracts/machine-parts";
import { resolveMotorAxis, setMotorAxisTarget } from "../contracts/motor-assembly";
import { buildCompleteFromZeroMotorAssembly } from "../contracts/motor-from-zero";
import { packageKey } from "../contracts/twin-device";
import { emptyWorkspace, parseWorkspace, type TwinWorkspace } from "../contracts/twin-simulation";
import { integrateContour } from "../src/lib/cnc-contour-kernel";
import oldCnc from "../public/assemblies/cnc-factory/contour.twin.json";

function build(ws: TwinWorkspace, kind: WorkshopKind, other: string[] = []) {
  const slots = componentSlots(ws, kind);
  return buildComponent(ws, kind, Object.fromEntries(slots.map(slot => [slot.id, slot.options[other.includes(slot.id) ? 1 : 0].key])));
}
const blank = buildCompleteFromZeroMotorAssembly();
const motor = buildDriveMotor(emptyWorkspace(), blank.workspace, blank.assembly, { model: "自造电机", qInductanceH: 0.001 });
const screw = build(motor.workspace, "screw"), guide = build(screw.workspace, "guide"), driver = build(guide.workspace, "driver");
const axis = buildFeedAxis(driver.workspace, motor.motorKey, 5, 5, { screw: screw.componentKey, guide: guide.componentKey, driver: driver.componentKey });
const axes = { x: axis.axisKey, y: axis.axisKey, z: axis.axisKey };
const spindle = build(axis.workspace, "spindle"), frame = build(spindle.workspace, "frame");
const fixture = build(frame.workspace, "fixture"), control = build(fixture.workspace, "control");
const parts = { frame: frame.componentKey, fixture: fixture.componentKey, control: control.componentKey, spindle: spindle.componentKey };
const program = "G21 G17 G90 G94\nG0 X30 Y18 Z5\nG1 Y40 Z-1 F600";
const solve = (ws: TwinWorkspace, keys = parts) => {
  const saved = buildThreeAxisCnc(ws, axes, program, keys);
  const bound = resolveIndependentContourAxes(saved.workspace, saved.layout, "cnc");
  const plan = planContourProgram(program, bound.contour);
  const wasm = new WebAssembly.Module(readFileSync(new URL("../public/modelica/runtime/contour-axis.wasm", import.meta.url)));
  const trace = integrateContour(bound.axes.map(a => a.parameters), plan, wasm);
  return { ...saved, bound, trace };
};

describe("从零组整机", () => {
  it("未完成的轴和整机只汇总装入的零件，补齐后草稿与成机用量相同", () => {
    const connections = { screw: screw.componentKey, guide: guide.componentKey, driver: driver.componentKey };
    const draft = feedAxisParts(motor.workspace, motor.motorKey, 5, {});
    expect(draft.parts.map(p => p.id)).toEqual(["motor", "table", "coupling", "bolts"]);
    expect(rollupDeviceParts(draft.workspace.packages, draft.parts).leafQuantity).toBe("16");
    const ready = feedAxisParts(driver.workspace, motor.motorKey, 5, connections);
    expect(ready.parts).toEqual(getDeviceParts(axis.workspace.packages.find(p => packageKey(p) === axis.axisKey)!));
    const partial = draftCncParts({ ...axes, y: "", z: "" }, { frame: parts.frame });
    expect(partial.map(p => p.id)).toEqual(["x", "frame"]);
    expect(rollupDeviceParts(control.workspace.packages, partial).leafQuantity).toBe("139");
    const machine = buildThreeAxisCnc(control.workspace, axes, program, parts);
    expect(draftCncParts(axes, parts)).toEqual(getDeviceParts(machine.workspace.packages.find(p => packageKey(p) === machine.cncKey)!));
    expect(motor.workspace.packages.some(p => p.axisPorts)).toBe(false);
  });

  it("从零路径要求三根自造轴及四个机床总成，不能把省略项交给教学模板", () => {
    expect(() => requireBuiltCnc(control.workspace, axes, parts)).not.toThrow();
    for (const slot of Object.keys(parts)) {
      expect(() => requireBuiltCnc(control.workspace, axes, { ...parts, [slot]: undefined })).toThrow(/未装/);
    }
    expect(() => requireBuiltCnc(control.workspace, { ...axes, y: "" }, parts)).toThrow(/Y 轴/);
    const legacy = buildFeedAxis(control.workspace, motor.motorKey, 5, 5);
    const device = legacy.workspace.packages.find(p => packageKey(p) === legacy.axisKey)!;
    expect(isBuiltAxis(legacy.workspace, device)).toBe(false);
    expect(() => requireBuiltCnc(legacy.workspace, { ...axes, x: legacy.axisKey }, parts)).toThrow(/X 轴/);
    const hybrid = buildThreeAxisCnc(legacy.workspace, { ...axes, x: legacy.axisKey }, program, parts);
    expect(openDriveCnc(hybrid.workspace, hybrid.layout.id).fromZero).toBe(false);
    const stock = buildThreeAxisCnc(legacy.workspace, axes, program, parts.spindle);
    expect(openDriveCnc(stock.workspace, stock.layout.id).fromZero).toBe(false);
  });
  it("整机由七个实装位置构成，轴重复引用按三套计，不混入教学总成", () => {
    const cnc = solve(control.workspace);
    const ws = parseWorkspace(JSON.parse(JSON.stringify(cnc.workspace)));
    const reopened = openDriveCnc(ws, cnc.layout.id);
    expect(reopened.components).toEqual(parts);
    expect(reopened.fromZero).toBe(true);
    expect(reopened.choices).toEqual(axes);
    expect(cnc.movingMassKg).toEqual(cnc.bound.axes.map(a => a.parameters.tableMassKg));
    expect(reopened.movingMassKg).toEqual(cnc.movingMassKg);
    const root = resolveContourAxes(ws, reopened.layout, "cnc").root;
    expect(Object.fromEntries(getDeviceParts(root).map(p => [p.id, p.packageKey]))).toEqual({ ...axes, ...parts });
    const report = rollupDeviceParts(ws.packages, [{ packageKey: cnc.cncKey, quantity: 1 }]);
    expect(report.complete).toBe(true);
    expect(report.leafQuantity).toBe(String(3 * 125 + 31 + 14 + 16 + 41));
    expect(ws.packages.filter(p => p.composition?.kind === "assembly" && p.manufacturer === "构元教学件")).toHaveLength(0);
    expect(cnc.bound.axes[1].sources.tableMassKg.contributors?.at(-1)).toMatchObject({ path: ["fixture"], packageKey: parts.fixture });
    expect(cnc.bound.axes[2].sources.tableMassKg.contributors?.at(-1)).toMatchObject({ path: ["spindle"], packageKey: parts.spindle });
  });

  it("床身限制机床坐标行程和轨迹加速度，越程在插补前拒绝", () => {
    const standard = solve(control.workspace);
    const lighter = build(standard.workspace, "frame", ["bed", "feet"]);
    const next = solve(lighter.workspace, { ...parts, frame: lighter.componentKey });
    expect(resolveFrame(lighter.workspace, lighter.componentKey).stiffnessNPerMm).toBeLessThan(resolveFrame(lighter.workspace, parts.frame).stiffnessNPerMm);
    expect(next.bound.contour.maxMm).toEqual([160, 120, 0]);
    expect(next.bound.contour.accelerationMmS2[0]).toBeLessThan(standard.bound.contour.accelerationMmS2[0]);
    expect(next.trace.programEndS).toBeGreaterThan(standard.trace.programEndS);
    expect(() => planContourProgram("G1 X141 F400", next.bound.contour)).toThrow(/行程/);
    expect(openDriveCnc(next.workspace, standard.layout.id).cncKey).toBe(standard.cncKey);
  });

  it("夹具按实际部件质量计入 Y，气缸行程与毛坯宽度不匹配则阻断", () => {
    const fs = resolveFixture(control.workspace, parts.fixture);
    expect(fixtureTrial(fs, 0.5).forceN).toBeCloseTo(0.5 * Math.PI * 16 ** 2);
    expect(fixtureTrial(fs, 0.5).timeMs).toBeCloseTo(10 * Math.PI * 16 ** 2 / 60);
    const standard = solve(control.workspace);
    const alternate = build(standard.workspace, "fixture", ["base"]);
    const variant = solve(alternate.workspace, { ...parts, fixture: alternate.componentKey });
    const mass = resolveFixture(variant.workspace, alternate.componentKey).massKg;
    expect(variant.bound.axes[1].parameters.tableMassKg).toBeCloseTo(variant.bound.axes[0].parameters.tableMassKg + mass);
    expect(variant.bound.axes[1].parameters.tableMassKg).toBeLessThan(standard.bound.axes[1].parameters.tableMassKg);
    expect(variant.bound.axes[0].parameters).toEqual(standard.bound.axes[0].parameters);
    expect(variant.bound.axes[2].parameters).toEqual(standard.bound.axes[2].parameters);
    const mismatch = build(control.workspace, "fixture", ["barrel", "piston"]);
    expect(() => solve(mismatch.workspace, { ...parts, fixture: mismatch.componentKey })).toThrow(/夹具|夹持|夹紧/);
  });

  it("整机电控按实际脉冲频率和导程限速，阀线圈与柜内电压不符不能执行", () => {
    const standard = solve(control.workspace);
    const slower = build(standard.workspace, "control", ["motion"]);
    const variant = solve(slower.workspace, { ...parts, control: slower.componentKey });
    expect(resolveControl(variant.workspace, slower.componentKey).pulseHz).toBe(30000);
    expect(variant.bound.contour.maxFeedMmMin).toEqual([900, 900, 900]);
    expect(variant.trace.programEndS).toBeGreaterThan(standard.trace.programEndS);
    const low = build(variant.workspace, "control", ["supply"]);
    expect(() => solve(low.workspace, { ...parts, control: low.componentKey })).toThrow(/电压|线圈/);
    const matching = build(low.workspace, "fixture", ["coil"]);
    expect(() => solve(matching.workspace, { ...parts, fixture: matching.componentKey, control: low.componentKey })).not.toThrow();
  });

  it("专业台从低频控制器换回标准件后，进给和工期与直接组装相同", () => {
    const direct = solve(control.workspace);
    const slow = build(direct.workspace, "control", ["motion", "output"]);
    const original = solve(slow.workspace, { ...parts, control: slow.componentKey });
    const root = original.bound.root;
    const result = deriveDeviceComposition(original.workspace, packageKey(root), [], { kind: "assembly",
      parts: getDeviceParts(root).map(p => p.id === "control" ? { ...p, packageKey: parts.control } : p) }, "快控");
    const layout = { ...original.layout, resources: [{ ...original.layout.resources[0], packageKey: result.rootKey }] };
    const updated = resolveIndependentContourAxes(result.workspace, layout, "cnc");
    expect(original.bound.contour.maxFeedMmMin).toEqual([450, 450, 450]);
    expect(updated.contour).toEqual(direct.bound.contour);
    expect(planContourProgram(program, updated.contour).programEndS).toEqual(direct.trace.programEndS);
  });

  it("专业台更换 X 导轨按当前修订重算行程，换回长导轨可释放原先的限值", () => {
    const short = build(control.workspace, "guide", ["rail"]);
    const feed = buildFeedAxis(short.workspace, motor.motorKey, 5, 5,
      { screw: screw.componentKey, guide: short.componentKey, driver: driver.componentKey });
    const direct = buildThreeAxisCnc(feed.workspace, axes, program, parts);
    const compact = buildThreeAxisCnc(direct.workspace, { ...axes, x: feed.axisKey }, program, parts);
    const move = "G21 G17 G90 G94\nG1 X160 F600";
    expect(compact.contour.maxMm[0]).toBe(120);
    expect(() => planContourProgram(move, compact.contour)).toThrow(/行程/);
    for (const [machine, currentKey, replacement, expected] of [
      [compact, feed.axisKey, guide.componentKey, direct.contour],
      [direct, axis.axisKey, short.componentKey, compact.contour],
    ] as const) {
      const current = compact.workspace.packages.find(p => packageKey(p) === currentKey)!;
      const changed = deriveDeviceComposition(compact.workspace, machine.cncKey, ["x"], { kind: "assembly",
        parts: getDeviceParts(current).map(p => p.id === "guide" ? { ...p, packageKey: replacement } : p) }, "换轨");
      const layout = { ...machine.layout, resources: [{ ...machine.layout.resources[0], packageKey: changed.rootKey }] };
      const ws = parseWorkspace(JSON.parse(JSON.stringify(upsertFactoryLayout(changed.workspace, layout))));
      const reopened = openDriveCnc(ws, layout.id);
      expect(reopened.contour).toEqual(expected);
      const mounted = resolveMotorAxis(ws, layout, "cnc", "x", 0);
      expect(mounted.port.source).toContain(`可用行程 ${mounted.travelMm} mm`);
      if (replacement === guide.componentKey) expect(planContourProgram(move, reopened.contour).programEndS).toBeGreaterThan(0);
    }
  });

  it("专业台移除外置驱动器不能沿用被拆件的限流和增益，正常无外驱轴仍可复算", () => {
    const prior = buildThreeAxisCnc(control.workspace, axes, program, parts);
    const mounted = prior.workspace.packages.find(p => packageKey(p) === axis.axisKey)!;
    const removed = deriveDeviceComposition(prior.workspace, prior.cncKey, ["x"], { kind: "assembly",
      parts: getDeviceParts(mounted).filter(p => p.id !== "driver") }, "拆驱动器");
    const layout = { ...prior.layout, resources: [{ ...prior.layout.resources[0], packageKey: removed.rootKey }] };
    const ws = parseWorkspace(JSON.parse(JSON.stringify(upsertFactoryLayout(removed.workspace, layout))));
    expect(() => openDriveCnc(ws, layout.id)).toThrow(/驱动/);
    const direct = buildFeedAxis(control.workspace, motor.motorKey, 5, 5, { screw: screw.componentKey, guide: guide.componentKey });
    const saved = buildThreeAxisCnc(direct.workspace, { ...axes, x: direct.axisKey }, program, parts);
    expect(resolveMotorAxis(saved.workspace, saved.layout, "cnc", "x", 0).parameters.currentGainOhm).toBe(8);
    const edited = structuredClone(saved.workspace);
    for (const pkg of edited.packages) {
      if (packageKey(pkg) === saved.cncKey || packageKey(pkg) === direct.axisKey) pkg.axisPorts![0].currentGainOhm = 4;
    }
    expect(() => openDriveCnc(edited, saved.layout.id)).toThrow(/驱动/);
  });

  it("历史轴没有独立根端口，改装自制夹具和主轴后也应带入 Y 和 Z 的附加质量", () => {
    const ws = parseWorkspace(oldCnc);
    const layout = ws.factories![0];
    const original = resolveIndependentContourAxes(ws, layout, "cnc-a");
    const replacements = { fixture: parts.fixture, spindle: parts.spindle };
    const revised = deriveDeviceComposition(ws, packageKey(original.root), [], {
      kind: "assembly", parts: getDeviceParts(original.root).map(p => p.id === "fixture" || p.id === "spindle"
        ? { ...p, packageKey: replacements[p.id] } : p),
    }, "装机试验", control.workspace.packages);
    const changed = { ...layout, resources: layout.resources.map(r => r.id === "cnc-a" ? { ...r, packageKey: revised.rootKey } : r) };
    const installed = resolveIndependentContourAxes(revised.workspace, changed, "cnc-a");
    expect(installed.axes[0].parameters).toEqual(original.axes[0].parameters);
    expect(installed.axes[1].parameters.tableMassKg).toBeCloseTo(5 + resolveFixture(revised.workspace, parts.fixture).massKg);
    expect(installed.axes[2].parameters.tableMassKg).toBeGreaterThan(5);
    expect(resolveMotorAxis(revised.workspace, changed, "cnc-a", installed.ports[1].id, 0).parameters).toEqual(installed.axes[1].parameters);
  });

  it("联轴套与紧固件都属于实际装配，移除后不能当作完整自制轴", () => {
    const root = control.workspace.packages.find(p => packageKey(p) === axis.axisKey)!;
    for (const removed of ["coupling", "bolts"]) {
      const revised = deriveDeviceComposition(control.workspace, axis.axisKey, [], {
        kind: "assembly", parts: getDeviceParts(root).filter(p => p.id !== removed),
      }, "缺安装件");
      const broken = revised.workspace.packages.find(p => packageKey(p) === revised.rootKey);
      expect(isBuiltAxis(revised.workspace, broken)).toBe(false);
      expect(() => buildThreeAxisCnc(revised.workspace, { ...axes, x: revised.rootKey }, program, parts)).toThrow(/联轴|螺栓/);
    }
  });

  it("自造机床的槽位不能用无关的现成零件代替，总装调整轴时保留已装的主轴", () => {
    const cnc = buildThreeAxisCnc(control.workspace, axes, program, parts);
    const next = buildThreeAxisCnc(cnc.workspace, axes, undefined, undefined, cnc.layout.id);
    expect(next.components).toEqual(parts);
    const axisRoot = cnc.workspace.packages.find(p => packageKey(p) === axis.axisKey)!;
    const bolts = getDeviceParts(axisRoot).find(p => p.id === "bolts")!;
    const invalidAxis = deriveDeviceComposition(cnc.workspace, axis.axisKey, [], { kind: "assembly",
      parts: getDeviceParts(axisRoot).map(p => p.id === "coupling" ? { ...p, packageKey: bolts.packageKey } : p) }, "错装");
    expect(() => buildThreeAxisCnc(invalidAxis.workspace, { ...axes, z: invalidAxis.rootKey }, program, parts)).toThrow(/联轴/);
    const root = cnc.workspace.packages.find(p => packageKey(p) === cnc.cncKey)!;
    for (const id of Object.keys(parts)) {
      const invalid = deriveDeviceComposition(cnc.workspace, cnc.cncKey, [], { kind: "assembly",
        parts: getDeviceParts(root).map(p => p.id === id ? { ...p, packageKey: bolts.packageKey } : p) }, "错装");
      const layout = { ...cnc.layout, resources: [{ ...cnc.layout.resources[0], packageKey: invalid.rootKey }] };
      expect(() => resolveIndependentContourAxes(invalid.workspace, layout, "cnc")).toThrow(/安装类型/);
    }
  });

  it("换件沿用指定机床的程序、单轴命令和工位，干净新机不复用旧的轴目标", () => {
    const original = solve(control.workspace);
    const layout = setMotorAxisTarget(original.layout, "cnc", "x", 31);
    layout.resources[0].positionM = [4, 2];
    const ws = upsertFactoryLayout(original.workspace, layout);
    const next = build(ws, "control", ["motion"]);
    const revised = buildThreeAxisCnc(next.workspace, axes, undefined, { ...parts, control: next.componentKey }, layout.id);
    expect(revised.layout.resources[0]).toMatchObject({ contourRun: { program }, axisTargetsMm: { x: 31 }, positionM: [4, 2] });
    const fresh = buildThreeAxisCnc(revised.workspace, axes, program, parts);
    expect(fresh.layout.resources[0].axisTargetsMm).toBeUndefined();
    expect(fresh.layout.id).not.toBe(layout.id);
    expect(setContourProgram(layout, "cnc", "").resources[0].contourRun?.program).toBe("");
  });

  it("旧机床仍能运行，缺少已声明的装配或子件时不能带病计算", () => {
    const ws = parseWorkspace(oldCnc), layout = ws.factories![0];
    const { root } = resolveIndependentContourAxes(ws, layout, "cnc-a");
    for (const model of ["CNC-FRAME","MACHINE-GUARD","JAW","CONTROL-HOUSING"]) {
      const partial = { ...ws, packages: ws.packages.filter(p => p.model !== model) };
      expect(() => resolveIndependentContourAxes(partial, layout, "cnc-a")).toThrow(/缺少/);
    }
    expect(getDeviceParts(root)).toHaveLength(5);
    const cnc = solve(control.workspace);
    for (const key of Object.values(parts)) {
      const partial = { ...cnc.workspace, packages: cnc.workspace.packages.filter(p => packageKey(p) !== key) };
      expect(() => openDriveCnc(partial, cnc.layout.id)).toThrow(/缺少/);
    }
    expect(() => solve(control.workspace, { ...parts, frame: parts.fixture })).toThrow(/床身|类型/);
  });
});
