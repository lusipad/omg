import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { resolveIndependentContourAxes } from "../contracts/cnc-contour";
import { getDeviceParts } from "../contracts/device-composition";
import { buildDriveMotor } from "../contracts/drive-motor";
import { buildFeedAxis, buildThreeAxisCnc } from "../contracts/drive-train";
import { buildComponent, componentSlots } from "../contracts/machine-parts";
import { buildCompleteFromZeroMotorAssembly } from "../contracts/motor-from-zero";
import { motorSpinCsv } from "../contracts/motor-spin";
import { runSpindle } from "../contracts/spindle-run";
import { packageKey, parseDevicePackage } from "../contracts/twin-device";
import { emptyWorkspace, parseWorkspace } from "../contracts/twin-simulation";
import project from "../public/assemblies/cnc-factory/contour.twin.json";
import CncContourResults from "../src/components/CncContourResults";

const program = "G21 G17 G90\nG1 X2 Y2 Z1 F300";
async function runtime() {
  const wasm = readFileSync(new URL("../public/modelica/runtime/contour-axis.wasm", import.meta.url));
  vi.resetModules();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(wasm))));
  return import("../src/lib/cnc-contour-runtime");
}
afterEach(() => vi.unstubAllGlobals());

it("CNC 从实际主轴修订计算独立起转，500 ms 后不延拓主轴采样", async () => {
  const blank = buildCompleteFromZeroMotorAssembly();
  const feed = buildDriveMotor(emptyWorkspace(), blank.workspace, blank.assembly, { model: "进给电机", qInductanceH: .001 });
  const drive = buildDriveMotor(feed.workspace, blank.workspace, blank.assembly, { model: "主轴电机", qInductanceH: .002 });
  const axis = buildFeedAxis(drive.workspace, feed.motorKey, 5, 5);
  const slots = componentSlots(axis.workspace, "spindle");
  const choices = Object.fromEntries(slots.map(slot =>
    [slot.id, slot.id === "motor" ? drive.motorKey : slot.options[0].key]));
  const spindle = buildComponent(axis.workspace, "spindle", choices);
  const axes = { x: axis.axisKey, y: axis.axisKey, z: axis.axisKey };
  const { workspace, layout } = buildThreeAxisCnc(spindle.workspace, axes, program, spindle.componentKey);
  const { runCncContour, contourTraceCsv } = await runtime();
  const result = await runCncContour(workspace, layout, "cnc", program);
  expect(result.spindle).toBeDefined();
  const spin = result.spindle!;
  expect(packageKey(spin)).toBe(spindle.componentKey);
  expect(spin.motorKey).toBe(drive.motorKey);
  expect(spin.voltageV).toBe(0.5);
  expect(spin.samples).toEqual(runSpindle(workspace, spindle.componentKey).samples);
  expect(spin.zMovingMassKg).toBeCloseTo(5 + spin.massKg);
  expect(spin.samples[0].timeMs).toBe(0);
  expect(spin.samples.at(-1)?.timeMs).toBe(500);
  expect(spin.samples.some(s => s.speedRpm > 0 && s.currentA > 0)).toBe(true);
  expect(result.endS).toBeGreaterThan(0.5);
  const csv = motorSpinCsv(spin.samples).trim().split("\r\n");
  expect(csv).toHaveLength(spin.samples.length + 1);
  expect(Number(csv.at(-1)?.split(",")[0])).toBe(500);
  expect(contourTraceCsv(result).trim().split("\r\n")).toHaveLength(result.samples.length + 1);
  const html = renderToStaticMarkup(createElement(CncContourResults, { result }));
  expect(html).toContain(spin.model);
  expect(html).toContain("0–500 ms");
  expect(html).toContain("未计切削反力");
  expect(html).toContain("导出试转 CSV");
  const shaft = slots.find(slot => slot.id === "shaft")!.options[1].key;
  const heavier = buildComponent(workspace, "spindle", { ...choices, shaft });
  const revised = buildThreeAxisCnc(heavier.workspace, axes, program, heavier.componentKey);
  const second = await runCncContour(revised.workspace, revised.layout, "cnc", program);
  expect(second.spindle!.revision).not.toBe(spin.revision);
  expect(second.spindle!.samples[5].speedRpm).toBeLessThan(spin.samples[5].speedRpm);
  expect(second.spindle!.zMovingMassKg).toBeGreaterThan(spin.zMovingMassKg);
  expect(second.samples.map(s => s.actualMm.slice(0, 2))).toEqual(result.samples.map(s => s.actualMm.slice(0, 2)));
  expect(second.samples.some((s, i) => s.actualMm[2] !== result.samples[i].actualMm[2])).toBe(true);
});

it("教学主轴和没有主轴槽的历史机床保留三轴原有反馈，不生成自造主轴试转", async () => {
  const { runCncContour } = await runtime();
  const workspace = parseWorkspace(project), layout = workspace.factories![0];
  const { root } = resolveIndependentContourAxes(workspace, layout, "cnc-a");
  const historical = parseDevicePackage({ ...root, composition: { ...root.composition,
    parts: getDeviceParts(root).filter(part => part.id !== "spindle") } });
  const before = await runCncContour(workspace, layout, "cnc-a", program);
  const after = await runCncContour({ ...workspace, packages: workspace.packages.map(p => p === root ? historical : p) }, layout, "cnc-a", program);
  expect(before.spindle).toBeUndefined();
  expect(after.spindle).toBeUndefined();
  expect(after.samples).toEqual(before.samples);
  expect(renderToStaticMarkup(createElement(CncContourResults, { result: after }))).not.toContain("主轴空载试转");
});
