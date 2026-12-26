import { describe, expect, it } from "vitest";
import { resolveIndependentContourAxes, setContourProgram } from "../contracts/cnc-contour";
import { compositionRollupCsv, partsBomToCsv, rollupDeviceParts } from "../contracts/device-composition";
import { parseMaterialTable } from "../contracts/material-import";
import { buildFeedAxis, buildThreeAxisCnc, openDriveCnc, resolveFeedAxis } from "../contracts/drive-train";
import { factoryStructureSnapshot } from "../contracts/factory-structure";
import { configureMachining, machiningParts } from "../contracts/machining";
import { buildComponent, componentSlots } from "../contracts/machine-parts";
import { DEFAULT_CUT, CUTTING_TOOLS, STOCK_BLANKS, machiningSpec, type MachinedRecord } from "../contracts/machining-spec";
import { createMachinedPart, machinedStockState } from "../contracts/machined-part";
import { packageKey, parseDevicePackage } from "../contracts/twin-device";
import { parseWorkspace } from "../contracts/twin-simulation";
import { cuttingMachine } from "./cnc-cut-fixture";

const cnc = cuttingMachine();
const program = "G21 G90 G94\nG0 X30 Y20 Z4\nG1 Z-2 F120\nG1 X50 F480\nG0 Z5";
const run = () => configureMachining(cnc.workspace, cnc.layout, "cnc", DEFAULT_CUT);
const record = (): MachinedRecord => ({ ...DEFAULT_CUT, machineKey: cnc.cncKey, layoutId: cnc.layout.id, resourceId: "cnc", program,
  heightsMm: Array.from({ length: 18000 }, (_, i) => i >= 6000 && i < 7000 ? -2 : 0) });

describe("工序用料、成品和下游实装修订", () => {
  it("空夹具按可装范围保存，64 mm 夹持配置卸料后可换件、重开、再装夹", () => {
    const fixture = buildComponent(cnc.workspace, "fixture", Object.fromEntries(componentSlots(cnc.workspace, "fixture")
      .map(s => [s.id, s.options[s.id === "barrel" || s.id === "piston" ? 1 : 0].key])));
    const parts = { ...cnc.parts, fixture: fixture.componentKey };
    const installed = buildThreeAxisCnc(fixture.workspace, cnc.choices, undefined, parts);
    expect(installed.hardware.clamp).toBeUndefined();
    expect(() => configureMachining(installed.workspace, installed.layout, "cnc", DEFAULT_CUT)).toThrow(/夹具/);
    const setup = { ...DEFAULT_CUT, stockKey: STOCK_BLANKS.find(p => p.heightMm === 64)!.key };
    const fitted = configureMachining(installed.workspace, installed.layout, "cnc", setup);
    expect(resolveIndependentContourAxes(fitted.workspace, fitted.layout, "cnc").hardware.clamp?.distanceMm).toBe(6);
    const cleared = configureMachining(fitted.workspace, fitted.layout, "cnc");
    const reopened = openDriveCnc(parseWorkspace(cleared.workspace), cleared.layout.id);
    expect(reopened.machining).toBeUndefined();
    expect(() => configureMachining(reopened.workspace, reopened.layout, "cnc", setup)).not.toThrow();
  });
  it("装夹只加一次刀具和坯料的实际移动负载，工序与整机分别核料", () => {
    const { workspace, layout } = run();
    const spec = machiningSpec(DEFAULT_CUT);
    const { axes, movingMassKg } = resolveIndependentContourAxes(workspace, layout, "cnc");
    expect(movingMassKg[0]).toBe(cnc.movingMassKg[0]);
    expect(movingMassKg[1] - cnc.movingMassKg[1]).toBeCloseTo(0.1215, 10);
    expect(movingMassKg[2] - cnc.movingMassKg[2]).toBeCloseTo(spec.tool.massKg, 10);
    expect(axes[1].sources.tableMassKg.contributors?.at(-1)?.packageKey).toBe(spec.stock.key);
    expect(axes[2].sources.tableMassKg.contributors?.at(-1)?.packageKey).toBe(spec.tool.key);
    expect(cnc.layout.resources[0].machining).toBeUndefined();
    const saved = parseWorkspace(JSON.parse(JSON.stringify(workspace)));
    expect(openDriveCnc(saved, layout.id).movingMassKg).toEqual(movingMassKg);
    expect(setContourProgram(layout, "cnc", program).resources[0].machining).toEqual(DEFAULT_CUT);
    const snap = factoryStructureSnapshot(workspace, layout);
    expect(snap.report.leafQuantity).toBe("477");
    expect(rollupDeviceParts(snap.workspace.packages, [{ packageKey: cnc.cncKey, quantity: 1 }, ...machiningParts(DEFAULT_CUT)]).leafQuantity).toBe("479");
    expect(rollupDeviceParts(snap.workspace.packages, [spec.stock, spec.tool].map(p => ({ packageKey: p.key, quantity: 1 }))).leafQuantity).toBe("2");
    const removed = configureMachining(workspace, layout, "cnc", undefined);
    expect(openDriveCnc(removed.workspace, layout.id).movingMassKg).toEqual(cnc.movingMassKg);
  });

  it("换掉工序、程序或来源修订后不能将旧切削结果作为本次成品", () => {
    const { workspace, layout } = run();
    const product = record();
    const unloaded = configureMachining(workspace, layout, "cnc");
    const changed = configureMachining(workspace, layout, "cnc", { ...DEFAULT_CUT, rpm: 3600 });
    for (const ws of [unloaded.workspace, changed.workspace, { ...workspace, factories: [setContourProgram(layout, "cnc", "G0 Z1")] }]) {
      expect(() => createMachinedPart(ws, "旧件", product)).toThrow(/工序|机床|程序/);
    }
    expect(() => createMachinedPart(workspace, "旧件", { ...product, machineKey: cnc.axisKey })).toThrow(/机床/);
    expect(workspace.packages.some(p => p.machined)).toBe(false);
  });

  it("换刀、换料、夹持范围和修订缺失会改变装机或明确拒绝", () => {
    const second = { ...DEFAULT_CUT, toolKey: CUTTING_TOOLS.find(t => t.diameterMm === 4)!.key,
      stockKey: STOCK_BLANKS.find(s => s.heightMm === 55)!.key };
    const { workspace, layout } = configureMachining(cnc.workspace, cnc.layout, "cnc", second);
    const bound = resolveIndependentContourAxes(workspace, layout, "cnc");
    expect(bound.hardware.clamp?.distanceMm).toBe(15);
    expect(bound.movingMassKg[1]).toBeCloseTo(cnc.movingMassKg[1] + machiningSpec(second).stock.massKg);
    for (const key of [second.toolKey, second.stockKey]) {
      const partial = { ...workspace, packages: workspace.packages.filter(p => packageKey(p) !== key) };
      expect(() => openDriveCnc(partial, layout.id)).toThrow(/刀具|毛坯/);
    }
    expect(() => configureMachining(workspace, layout, "cnc", { ...second, rpm: 0 })).toThrow();
    expect(() => configureMachining(workspace, layout, "cnc", { ...second, toolKey: second.stockKey })).toThrow();
    const wrong = structuredClone(workspace);
    wrong.packages.find(p => packageKey(p) === second.toolKey)!.composition!.ratings!.massKg.value *= 2;
    expect(() => openDriveCnc(wrong, layout.id)).toThrow(/刀具/);
  });

  it("加工面随零件保存，成品下游只计一件，不能给另一种毛坯套用旧质量", () => {
    const { workspace } = run();
    const cut = record();
    const part = createMachinedPart(workspace, "定位板", cut);
    cut.heightsMm.fill(0);
    const ws = parseWorkspace(JSON.parse(JSON.stringify(part.workspace)));
    const product = ws.packages.find(p => packageKey(p) === part.partKey)!;
    const surface = machinedStockState(product);
    expect(surface.heights[6500]).toBe(-2);
    expect(surface.removedVolumeMm3).toBe(500);
    const mass = product.parameters!.massKg;
    if (mass.status !== "derived") throw new Error("成品未记录计算净重");
    expect(mass.value).toBeCloseTo(44500 * 2.7e-6, 10);
    expect(rollupDeviceParts(ws.packages, [{ packageKey: part.partKey, quantity: 1 }]).leafQuantity).toBe("1");
    expect(createMachinedPart(ws, "定位板", record()).partKey).toBe(part.partKey);
    const changed = record();
    changed.heightsMm[6500] = -3;
    expect(createMachinedPart(ws, "定位板", changed).partKey).not.toBe(part.partKey);
    for (const mutate of [(p: typeof product) => { p.machined!.heightsMm[6500] = -12; },
      (p: typeof product) => { p.machined!.heightsMm.pop(); },
      (p: typeof product) => { p.parameters!.massKg = { status: "derived", value: 0.81, unit: "kg" }; },
      (p: typeof product) => { if (p.mechanics?.kind === "part") p.mechanics.input.positionMm[2] += 10; }]) {
      const invalid = structuredClone(product);
      mutate(invalid);
      expect(() => parseDevicePackage(invalid)).toThrow();
    }
    expect(() => createMachinedPart(ws, "空走", cut)).toThrow(/去料|切削/);
  });

  it("成品复装另一根轴后按其净重求解，再把这根轴装入另一台 CNC", () => {
    const { workspace } = run();
    const part = createMachinedPart(workspace, "定位板", record());
    const loaded = buildFeedAxis(part.workspace, cnc.motorKey, 5, 5, { ...cnc.feed, payload: part.partKey });
    const result = resolveFeedAxis(loaded.workspace, loaded.axisKey, 10);
    expect(result.parameters.tableMassKg).toBeCloseTo(cnc.movingMassKg[0] + 44500 * 2.7e-6, 10);
    expect(result.sources.tableMassKg.contributors?.at(-1)).toMatchObject({ path: ["payload"], packageKey: part.partKey });
    const other = buildThreeAxisCnc(loaded.workspace, { ...cnc.choices, y: loaded.axisKey }, program, cnc.parts);
    expect(other.movingMassKg[1]).toBeCloseTo(cnc.movingMassKg[1] + 44500 * 2.7e-6, 10);
    expect(rollupDeviceParts(other.workspace.packages, [{ packageKey: other.cncKey, quantity: 1 }]).leafQuantity).toBe("478");
    const orders = rollupDeviceParts(other.workspace.packages, [{ packageKey: other.cncKey, quantity: 2 }]);
    const products = orders.rows.filter(row => row.netMassKg !== undefined);
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({ packageKey: part.partKey, quantity: "2" });
    expect(products[0].netMassKg).toBeCloseTo(0.12015, 12);
    const csv = partsBomToCsv(orders.rows);
    expect(csv).toContain("单件净重(g)");
    expect(csv).toContain(",2,件,leaf,120.150000");
    expect(parseMaterialTable(csv).find(row => row.model === "定位板")).toMatchObject({ quantity: 2 });
    expect(compositionRollupCsv(orders)).toContain(",leaf,2,120.150000");
    const unloaded = buildFeedAxis(other.workspace, cnc.motorKey, 5, 5, { ...cnc.feed, baseKey: loaded.axisKey });
    expect(unloaded.axisKey).toBe(cnc.axisKey);
    expect(() => buildFeedAxis(other.workspace, cnc.motorKey, 5, 5, { ...cnc.feed, payload: DEFAULT_CUT.toolKey })).toThrow(/加工件|成品/);
  });
});
