import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setContourProgram } from "../contracts/cnc-contour";
import { rollupDeviceParts } from "../contracts/device-composition";
import { buildFeedAxis, buildThreeAxisCnc, resolveFeedAxis } from "../contracts/drive-train";
import { createMachinedPart, machinedStockState } from "../contracts/machined-part";
import { configureMachining } from "../contracts/machining";
import { CUTTING_TOOLS, DEFAULT_CUT, STOCK_BLANKS, type MachiningSettings } from "../contracts/machining-spec";
import { createFeedbackStockPlayback } from "../contracts/milo-stock";
import { packageKey } from "../contracts/twin-device";
import { parseWorkspace } from "../contracts/twin-simulation";
import { compareCncLoads, contourTraceCsv, runCncContour } from "../src/lib/cnc-contour-runtime";
import { runMotorSamples } from "../src/lib/modelica-motor-runtime";
import { cuttingMachine } from "./cnc-cut-fixture";

const cnc = cuttingMachine();
const program = readFileSync(new URL("../public/assemblies/cnc-factory/circular-pocket.nc", import.meta.url), "utf8");
const path = "G21 G17 G90 G94\nG0 X20 Y30 Z4\nG1 Z-2 F100\nG1 X50 F400\nG0 Z5";
const execute = (settings: MachiningSettings, code = path) => {
  const { workspace, layout } = configureMachining(cnc.workspace, cnc.layout, "cnc", settings);
  return runCncContour(workspace, layout, "cnc", code);
};
beforeEach(() => {
  vi.stubGlobal("fetch", async (url: string) => new Response(Uint8Array.from(
    readFileSync(new URL("../public" + new URL(url, "https://local.test").pathname, import.meta.url)))));
});
afterEach(() => vi.unstubAllGlobals());

describe("三轴反馈铣削 → 成品 → 新机器", () => {
  it("刀尖真实反馈决定最终高度、净重与耗能，反复拖动时间条不能改写成品", async () => {
    const result = await execute(DEFAULT_CUT, program);
    const cut = result.cutting!;
    expect(cut.samples).toHaveLength(result.samples.length);
    expect(cut.record).toMatchObject({ ...DEFAULT_CUT, program, layoutId: cnc.layout.id, machineKey: cnc.cncKey });
    const stock = createFeedbackStockPlayback(cut.path, cut.geometry);
    const end = stock.seek(result.endS);
    expect(cut.removedVolumeMm3).toBeCloseTo(end.removedVolumeMm3, 7);
    const contrast = await compareCncLoads(result);
    expect(contrast.fixed.removedVolumeMm3).toBeCloseTo(2121, 1);
    expect(cut.removedVolumeMm3).toBeCloseTo(2114.746, 2);
    expect(cut.accuracy.excessVolumeMm3).toBeGreaterThan(5);
    expect(cut.accuracy.gougeVolumeMm3).toBeLessThan(0.001);
    expect(cut.maxDepthMm).toBeCloseTo(3, 2);
    expect(cut.record!.heightsMm).toEqual(Array.from(end.heights));
    expect(cut.massKg).toBeCloseTo((45000 - cut.removedVolumeMm3) * 2.7e-6, 10);
    expect(cut.energyJ).toBeCloseTo(cut.removedVolumeMm3 * 0.4, 8);
    expect(cut.samples.at(-1)!.energyJ).toBeCloseTo(cut.removedVolumeMm3 * cut.stock.material.energyJMm3, 4);
    expect(cut.peakPowerW).toBeGreaterThan(10);
    expect(cut.peakPowerW).toBeLessThan(cut.availablePowerW);
    expect(cut.samples[0].rpm).toBeCloseTo(3000, 2);
    expect(cut.samples.some(s => s.rpm < 2990 && s.currentA > 1)).toBe(true);
    expect(cut.samples.every((s, i) => s.timeS === result.samples[i].timeS && (!i || s.removedVolumeMm3 >= cut.samples[i - 1].removedVolumeMm3))).toBe(true);
    expect(contourTraceCsv(result).split("\r\n")[0]).toContain("spindle_rpm");
    expect(stock.seek(0).removedVolumeMm3).toBe(0);
    const fitted = configureMachining(cnc.workspace, cnc.layout, "cnc", DEFAULT_CUT);
    const part = createMachinedPart(fitted.workspace, "圆槽安装板", cut.record!);
    const ws = parseWorkspace(JSON.parse(JSON.stringify(part.workspace)));
    const actual = ws.packages.find(p => packageKey(p) === part.partKey)!;
    expect(machinedStockState(actual).heights).toEqual(stock.seek(result.endS).heights);
    const other = buildFeedAxis(ws, cnc.motorKey, 5, 5, { ...cnc.feed, payload: part.partKey });
    const module = new WebAssembly.Module(readFileSync(new URL("../public/modelica/runtime/motor-axis.wasm", import.meta.url)));
    const x = async (k: string) => (await runMotorSamples(resolveFeedAxis(other.workspace, k, 10).parameters, module)).samples.find(s => s.timeMs === 100)!.positionMm;
    expect(Math.abs(await x(cnc.axisKey) - await x(other.axisKey))).toBeGreaterThan(1e-6);
    const bom = rollupDeviceParts(other.workspace.packages, [{ packageKey: other.axisKey, quantity: 1 }]);
    expect(bom.leafQuantity).toBe("126");
    expect(bom.rows.some(p => p.packageKey === DEFAULT_CUT.stockKey || p.packageKey === DEFAULT_CUT.toolKey)).toBe(false);
  }, 45000);

  it("同一铝板在最后一层放慢横向进给，指令面不变，反馈余料和成品净重下降", async () => {
    const finish = readFileSync(new URL("../public/assemblies/cnc-factory/pocket-finish.nc", import.meta.url), "utf8");
    const first = await execute(DEFAULT_CUT, program);
    const second = await execute(DEFAULT_CUT, finish);
    const a = first.cutting!, b = second.cutting!;
    expect(second.programEndS).toBeGreaterThan(first.programEndS);
    expect(b.accuracy.targetMm).toEqual(a.accuracy.targetMm);
    expect(a.accuracy.deviatingCells).toBeGreaterThan(0);
    expect(b.accuracy.deviatingCells).toBe(0);
    expect(b.accuracy.excessVolumeMm3).toBeLessThan(0.001);
    expect(b.accuracy.gougeVolumeMm3).toBeLessThan(0.001);
    expect(b.massKg).toBeLessThan(a.massKg);
  }, 30000);

  it("把首件装到另一台 CNC 的 Y 轴，再次去料只扣新毛坯，保留首件和夹具的全重", async () => {
    const first = configureMachining(cnc.workspace, setContourProgram(cnc.layout, "cnc", path), "cnc", DEFAULT_CUT);
    const cut = (await runCncContour(first.workspace, first.layout, "cnc", path)).cutting!;
    const part = createMachinedPart(first.workspace, "随台定位板", cut.record!);
    const y = buildFeedAxis(part.workspace, cnc.motorKey, 5, 5, { ...cnc.feed, payload: part.partKey });
    const machine = buildThreeAxisCnc(y.workspace, { ...cnc.choices, y: y.axisKey }, path, cnc.parts);
    const work = configureMachining(machine.workspace, machine.layout, "cnc", DEFAULT_CUT);
    const next = (await runCncContour(work.workspace, work.layout, "cnc", path)).cutting!;
    const fixed = cnc.movingMassKg[1] + cut.massKg;
    expect(next.samples[0].yMovingMassKg).toBeCloseTo(fixed + next.stock.massKg, 12);
    expect(next.samples.at(-1)!.yMovingMassKg).toBeCloseTo(fixed + next.massKg, 12);
    expect(next.samples.at(-1)!.yMovingMassKg).toBeLessThan(next.samples[0].yMovingMassKg);
    const bill = rollupDeviceParts(work.workspace.packages, [{ packageKey: machine.cncKey, quantity: 1 }]);
    expect(bill.rows.find(row => row.packageKey === part.partKey)?.netMassKg).toBeCloseTo(cut.massKg, 12);
  }, 20000);

  it("相同程序换刀改槽宽，换材料改质量和负载，换转速改主轴响应", async () => {
    const a = (await execute(DEFAULT_CUT)).cutting!;
    const b = (await execute({ ...DEFAULT_CUT, toolKey: CUTTING_TOOLS.find(t => t.diameterMm === 4)!.key })).cutting!;
    const c = (await execute({ ...DEFAULT_CUT, stockKey: STOCK_BLANKS.find(s => s.material.name === "聚甲醛")!.key })).cutting!;
    const d = (await execute({ ...DEFAULT_CUT, rpm: 4000 })).cutting!;
    expect(b.removedVolumeMm3).toBeLessThan(a.removedVolumeMm3);
    expect(b.massKg).toBeGreaterThan(a.massKg);
    expect(c.energyJ).toBeLessThan(a.energyJ);
    expect(c.massKg).toBeLessThan(a.massKg);
    expect(d.samples[0].rpm).toBeCloseTo(4000, 2);
    expect(d.rampS).toBeGreaterThan(a.rampS);
  }, 25000);

  it("Ø4 刀沿用原刀路会留下余料，缩小径向步距并扩大刀心半径后覆盖 Ø30 圆槽", async () => {
    const settings = { toolKey: CUTTING_TOOLS.find(t => t.diameterMm === 4)!.key,
      stockKey: STOCK_BLANKS.find(s => s.widthMm === 80 && s.material.name === "聚甲醛")!.key, rpm: 4000 };
    const original = (await execute(settings, program)).cutting!;
    const revised = readFileSync(new URL("../public/assemblies/cnc-factory/pocket-4mm.nc", import.meta.url), "utf8");
    const finished = (await execute(settings, revised)).cutting!;
    const missed = (cut: typeof original) => cut.record!.heightsMm.filter((z, i) => {
      const { columns, cellSizeMm } = cut.geometry;
      const r = Math.hypot((i % columns + 0.5) * cellSizeMm - 36, (Math.floor(i / columns) + 0.5) * cellSizeMm - 30);
      return r <= 15 ? Math.abs(z + 3) > 0.01 : z < -0.01;
    });
    expect(missed(original).length).toBeGreaterThan(0);
    expect(missed(finished)).toHaveLength(0);
    expect(finished.removedVolumeMm3).toBeCloseTo(2121, 2);
  }, 30000);

  it("空走无成品，快移入料、夹爪干涉、超深、过载和不可达转速阻止出件", async () => {
    const air = await execute(DEFAULT_CUT, "G0 X20 Y20 Z4");
    expect(air.cutting?.removedVolumeMm3).toBe(0);
    expect(air.cutting?.record).toBeUndefined();
    await expect(execute(DEFAULT_CUT, "G0 X20 Y20 Z4\nG0 Z-2")).rejects.toThrow(/快移/);
    await expect(execute(DEFAULT_CUT, path.replace("Y30", "Y1").replace("Z-2", "Z-3"))).rejects.toThrow(/夹爪/);
    await expect(execute(DEFAULT_CUT, path.replace("Z-2", "Z-8"))).rejects.toThrow(/刃长/);
    await expect(execute({ ...DEFAULT_CUT, rpm: 150 }, program)).rejects.toThrow(/过载/);
    await expect(execute({ ...DEFAULT_CUT, rpm: 9000 })).rejects.toThrow(/转速/);
  }, 20000);

  it("未设置工序的原机保持原版反馈和轨迹列，不生成加工件", async () => {
    const old = await runCncContour(cnc.workspace, cnc.layout, "cnc", path);
    expect(old.cutting).toBeUndefined();
    expect(contourTraceCsv(old).split("\r\n")[0]).not.toContain("spindle_rpm");
  });

  it("斜向快退及保持段迟到的 G0 入料均不能冒充进给切削", async () => {
    const start = "G21 G17 G90 G94\nG0 X20 Y30 Z4\n";
    await expect(execute(DEFAULT_CUT, start + "G1 Z-1 F120\nG0 X50 Z-0.99")).rejects.toThrow(/快移/);
    await expect(execute(DEFAULT_CUT, start + "G0 Z-0.3")).rejects.toThrow(/快移/);
    await expect(execute(DEFAULT_CUT, start + "G1 Z-1 F120\nG0 Z5")).resolves.toHaveProperty("cutting.record");
  });

  it("检查刀盘和两只夹爪的整个矩形，薄板上方仍可通过", async () => {
    const start = "G21 G17 G90 G94\nG0 X20 Y30 Z4\nG1 Z-1 F120\nG0 Z4\n";
    for (const y of [-5, 65]) {
      await expect(execute(DEFAULT_CUT, start + `G0 X20 Y${y}\nG1 Z-3 F120\nG0 Z5`)).rejects.toThrow(/夹爪/);
    }
    const thin = { ...DEFAULT_CUT, stockKey: STOCK_BLANKS.find(s => s.thicknessMm === 6)!.key };
    await expect(execute(thin, "G0 Z1")).resolves.toHaveProperty("cutting.removedVolumeMm3", 0);
  });

  it("瞬态停转和需求超出可用功率有独立的诊断", async () => {
    const low = { toolKey: CUTTING_TOOLS[1].key, stockKey: STOCK_BLANKS.find(s => s.widthMm === 80 && s.material.name === "聚甲醛")!.key, rpm: 10 };
    await expect(execute(low)).rejects.toThrow(/停转/);
    const steel = { ...DEFAULT_CUT, stockKey: STOCK_BLANKS.find(s => s.material.name === "钢")!.key };
    await expect(execute(steel, program)).rejects.toThrow(/过载.*可用/);
  });
});
