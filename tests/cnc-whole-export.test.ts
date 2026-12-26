import { readFileSync } from "node:fs";
import { unzipSync, zipSync } from "three/examples/jsm/libs/fflate.module.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveContourAxes } from "../contracts/cnc-contour";
import { getDeviceParts, rollupDeviceParts } from "../contracts/device-composition";
import { buildDriveMotor } from "../contracts/drive-motor";
import { buildFeedAxis, buildThreeAxisCnc } from "../contracts/drive-train";
import { factoryStructureSnapshot } from "../contracts/factory-structure";
import { buildComponent, componentSlots, resolveComponentParts, type WorkshopKind } from "../contracts/machine-parts";
import { configureMachining } from "../contracts/machining";
import { CUTTING_TOOLS, DEFAULT_CUT } from "../contracts/machining-spec";
import { resolveMotorAxis } from "../contracts/motor-assembly";
import { buildCompleteFromZeroMotorAssembly } from "../contracts/motor-from-zero";
import { packageKey, type DevicePackage } from "../contracts/twin-device";
import { emptyWorkspace, parseWorkspace } from "../contracts/twin-simulation";
import { exportCncContour } from "../src/lib/cnc-contour-export";
import { runCncContour } from "../src/lib/cnc-contour-runtime";
import { exportMotorAxis } from "../src/lib/motor-axis-export";
import { prepareStudioExampleJoin } from "../src/lib/studio-example-workspace";
import { inspectWorkbenchFiles } from "../src/lib/workbench-import";
import cutFeed from "../public/modelica/runtime/cut-feed-axis.json";

const program = "G21 G17 G90 G94\nG1 X2 Y2 Z-1 F300\nG3 X0 Y2 I-1 J0\n";

function assemble(compact: boolean) {
  const draft = buildCompleteFromZeroMotorAssembly();
  const motor = buildDriveMotor(emptyWorkspace(), draft.workspace, draft.assembly, { model: "整机试验电机", qInductanceH: 0.001 });
  let ws = motor.workspace;
  function make(kind: WorkshopKind, alternate: string[] = []) {
    const choices = componentSlots(ws, kind).map(({ id, options }) =>
      [id, options[alternate.includes(id) ? 1 : 0].key]);
    const part = buildComponent(ws, kind, Object.fromEntries(choices));
    ws = part.workspace;
    return part.componentKey;
  }
  const feed = { screw: make("screw"), guide: make("guide"), driver: make("driver") };
  const components = { frame: make("frame"), fixture: make("fixture"), control: make("control"), spindle: make("spindle") };
  const axis = buildFeedAxis(ws, motor.motorKey, 5, 5, feed);
  const slots = { x: axis.axisKey, y: axis.axisKey, z: axis.axisKey };
  const standard = buildThreeAxisCnc(axis.workspace, slots, program, components);
  ws = standard.workspace;
  const selected = compact ? { ...components, frame: make("frame", ["bed", "feet"]), control: make("control", ["motion"]) } : components;
  const machine = compact ? buildThreeAxisCnc(ws, slots, program, selected) : standard;
  return { ...machine, components: selected, slots, motorKey: motor.motorKey };
}

beforeEach(() => {
  vi.stubGlobal("fetch", async (url: string) => {
    const path = new URL(url, "https://local.test").pathname;
    return new Response(Uint8Array.from(readFileSync(new URL("../public" + path, import.meta.url))));
  });
});
afterEach(() => vi.unstubAllGlobals());

it.each([["标准整机", false], ["另存轻型床身与低频电控", true]] as const)("%s 导出三轴原生工程，回导保留实装修订及反馈", async (_, compact) => {
  const { workspace, layout, cncKey, motorKey, components, slots } = assemble(compact);
  const mounted = resolveContourAxes(workspace, layout, "cnc");
  const blob = await exportCncContour(workspace, layout, "cnc", program);
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const text = (name: string) => new TextDecoder().decode(files[name]);
  const map = JSON.parse(text("contour-map.json"));
  expect(map).not.toHaveProperty("machining");
  expect(map).toMatchObject({ rootKey: cncKey, motorKey, profile: mounted.contour });
  if (compact) {
    expect(map.profile.maxMm).toEqual([160, 120, 0]);
    expect(map.profile.maxFeedMmMin).toEqual([900, 900, 900]);
    expect(map.profile.accelerationMmS2[0]).toBeLessThan(180);
  }
  expect(text("program.nc")).toBe(program);
  expect(text("AssembledMotor.mo")).toContain('qInductanceH(unit="H")=0.001;');
  for (const [i, axis] of mounted.axes.entries()) {
    const coordinate = axis.port.id.toUpperCase();
    const record = map.axes[i];
    expect(record).toMatchObject({ coordinate, motorKey, axisKey: slots.x, axisPath: [axis.port.id] });
    for (const key of Object.keys(axis.sources) as (keyof typeof axis.sources)[]) {
      if (key === "targetMm") continue;
      expect(record.parameterSources[key]).toEqual(axis.sources[key]);
      expect(record.parameters[key]).toBe(axis.parameters[key]);
    }
    const declaration = text("ContourRun.mo").split(`TrackingAxis axis${coordinate}(`)[1].split(");")[0];
    expect(declaration).toContain(`tableMassKg=${axis.parameters.tableMassKg},`);
    expect(record.parameterSources.leadMmPerRev.path).toEqual([axis.port.id, "screw", "shaft"]);
    expect(record.parameterSources.currentGainOhm.path).toEqual([axis.port.id, "driver", "controller"]);
  }
  for (const [index, id] of [[1, "fixture"], [2, "spindle"]] as const) {
    expect(map.axes[index].parameterSources.tableMassKg.contributors).toContainEqual(
      expect.objectContaining({ path: [id], packageKey: components[id] }));
    expect(map.axes[index].parameters.tableMassKg).toBeGreaterThan(map.axes[0].parameters.tableMassKg);
  }

  const snapshot = parseWorkspace(JSON.parse(text("contour.twin.json")));
  expect(snapshot.factories?.map(f => f.id)).toEqual([layout.id]);
  const imported = await inspectWorkbenchFiles([new File([blob], "整机-Modelica.zip")]);
  if (imported.kind !== "project" || imported.contourFocus !== "cnc") throw new Error("应恢复自造整机及其三轴程序");
  expect(imported.workspace).toEqual(snapshot);
  const restored = resolveContourAxes(snapshot, snapshot.factories![0], "cnc");
  expect(Object.fromEntries(getDeviceParts(restored.root).map(p => [p.id, p.packageKey]))).toEqual({ ...slots, ...components });
  expect(restored.axes.map(a => a.sources)).toEqual(mounted.axes.map(a => a.sources));
  const roots = [{ packageKey: cncKey, quantity: 1 }];
  const bom = rollupDeviceParts(snapshot.packages, roots);
  expect(bom).toEqual(rollupDeviceParts(workspace.packages, roots));
  expect(bom.complete).toBe(true);
  const quantity = (part: DevicePackage) => bom.rows.find(row => row.packageKey === packageKey(part))?.quantity;
  expect(quantity(restored.axes[0].rotor)).toBe("4");
  expect(quantity(resolveComponentParts(snapshot, components.fixture, "fixture").seals)).toBe("2");
  expect(quantity(resolveComponentParts(snapshot, components.spindle, "spindle").balls)).toBe("16");
  const before = await runCncContour(workspace, layout, "cnc", program);
  expect(before.setup?.movingMassKg).toEqual(mounted.axes.map(a => a.parameters.tableMassKg));
  expect(before.setup?.hardware).toEqual(mounted.hardware);
  const after = await runCncContour(imported.workspace, imported.workspace.factories![0], imported.contourFocus, restored.resource.contourRun!.program);
  expect(after.samples.some(sample => sample.actualMm[2] < 0)).toBe(true);
  expect(after.samples).toEqual(before.samples);
  expect(after.spindle?.samples).toEqual(before.spindle!.samples);

  map.axes[1].parameterSources.tableMassKg.contributors.at(-1).path = ["spindle"];
  files["contour-map.json"] = new TextEncoder().encode(JSON.stringify(map));
  await expect(inspectWorkbenchFiles([new File([zipSync(files, { level: 0 })], "改动来源.zip")])).rejects.toThrow(/来源|快照/);
});

it("三轴 ZIP 保留显式工序，刀具和毛坯不计入机床本体用量", async () => {
  const machine = assemble(false);
  const { workspace, layout } = configureMachining(machine.workspace, machine.layout, "cnc", DEFAULT_CUT);
  const machining = layout.resources[0].machining!;
  const snapshot = factoryStructureSnapshot(workspace, layout);
  expect(snapshot.report).toEqual(factoryStructureSnapshot(machine.workspace, machine.layout).report);
  expect(snapshot.workspace.packages.map(packageKey)).toEqual(expect.arrayContaining([machining.toolKey, machining.stockKey]));

  const changed = program.replace("F300", "F240");
  const blob = await exportCncContour(workspace, layout, "cnc", changed);
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const map = JSON.parse(new TextDecoder().decode(files["contour-map.json"]));
  expect(map.machining).toEqual(machining);
  expect(map.wasmSha256).toBe(cutFeed.wasmSha256);
  expect(map.loads).toMatchObject({ model: cutFeed.model, massAxis: "Y" });
  for (const [index, input, key] of [[1, "stock", machining.stockKey], [2, "tool", machining.toolKey]] as const) {
    expect(map.axes[index].parameterSources.tableMassKg.contributors).toContainEqual(
      expect.objectContaining({ path: ["machining", input], packageKey: key }));
  }
  const restored = await inspectWorkbenchFiles([new File([blob], "工序.zip")]);
  if (restored.kind !== "project") throw new Error("未能恢复工序");
  expect(restored.workspace.factories![0].resources[0]).toMatchObject({ machining, contourRun: { program: changed } });
  const altered = (path: string, data: unknown) => inspectWorkbenchFiles([new File([zipSync({
    ...files, [path]: new TextEncoder().encode(JSON.stringify(data)),
  }, { level: 0 })], "改动工序.zip")]);
  await expect(altered("contour-map.json", { ...map, machining: { ...machining, rpm: machining.rpm + 1 } })).rejects.toThrow(/工序|快照/);
  await expect(altered("contour-map.json", { ...map, machining: undefined })).rejects.toThrow(/工序|快照/);
  for (const key of [machining.toolKey, machining.stockKey]) {
    const missing = { ...restored.workspace, packages: restored.workspace.packages.filter(pkg => packageKey(pkg) !== key) };
    await expect(exportCncContour(missing, layout, "cnc", program)).rejects.toThrow(/刀具|毛坯|工序/);
    await expect(altered("contour.twin.json", missing)).rejects.toThrow(/刀具|毛坯|工序/);
  }
});

it.each([["y", "stockKey"], ["z", "toolKey"]] as const)("%s 轴 ZIP 可恢复工序及装机载荷来源，拒绝工艺件错装", async (id, input) => {
  const machine = assemble(false);
  const { workspace, layout } = configureMachining(machine.workspace, machine.layout, "cnc", DEFAULT_CUT);
  const machining = layout.resources[0].machining!;
  const axisZip = await exportMotorAxis(workspace, layout, "cnc", id, 10);
  const axisFiles = unzipSync(new Uint8Array(await axisZip.arrayBuffer()));
  const axisMap = JSON.parse(new TextDecoder().decode(axisFiles["motor-map.json"]));
  const axisProject = await inspectWorkbenchFiles([new File([axisZip], "工序单轴.zip")]);
  if (axisProject.kind !== "project") throw new Error("未能恢复单轴试验");
  const axis = resolveMotorAxis(axisProject.workspace, axisProject.workspace.factories![0], "cnc", id);
  expect(axis.resource.machining).toEqual(machining);
  expect(axisMap.parameters).toEqual(axis.parameters);
  expect(axisMap.parameterSources).toEqual(axis.sources);
  expect(axis.sources.tableMassKg.contributors).toContainEqual(expect.objectContaining({ packageKey: machining[input] }));

  axisMap.parameterSources.tableMassKg.path = ["spindle"];
  const badSources = { ...axisFiles, "motor-map.json": new TextEncoder().encode(JSON.stringify(axisMap)) };
  await expect(inspectWorkbenchFiles([new File([zipSync(badSources, { level: 0 })], "错误载荷.zip")])).rejects.toThrow(/来源|快照/);
  const installed = JSON.parse(new TextDecoder().decode(axisFiles["installed.twin.json"]));
  installed.factories[0].resources[0].machining.stockKey = machining.toolKey;
  axisFiles["installed.twin.json"] = new TextEncoder().encode(JSON.stringify(installed));
  await expect(inspectWorkbenchFiles([new File([zipSync(axisFiles, { level: 0 })], "错装毛坯.zip")])).rejects.toThrow(/毛坯|工序/);
});

it("试用机床加入当前工程时携带已装刀具和毛坯，保留工序并排除闲置刀具", () => {
  const machine = assemble(false);
  const trial = configureMachining(machine.workspace, machine.layout, "cnc", DEFAULT_CUT);
  const selected = { ...DEFAULT_CUT, toolKey: CUTTING_TOOLS[1].key };
  const { workspace } = configureMachining(trial.workspace, trial.layout, "cnc", selected);
  const joined = parseWorkspace(prepareStudioExampleJoin("factory", emptyWorkspace(), workspace).next);
  const restored = resolveContourAxes(joined, joined.factories![0], "cnc");
  expect(restored.resource.machining).toEqual(selected);
  expect(joined.packages.map(packageKey)).not.toContain(DEFAULT_CUT.toolKey);
  expect(prepareStudioExampleJoin("factory", joined, workspace).replacement).toBeUndefined();
});
