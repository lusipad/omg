import { readFile } from "node:fs/promises";
import loadMujoco from "@mujoco/mujoco";
import { Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { solveArticulatedAssembly } from "../contracts/articulated-kinematics";
import { configureMachining } from "../contracts/machining";
import { estimatePartMassAndCost } from "../contracts/machine-evolution";
import { parseMaterialTable } from "../contracts/material-import";
import { mountMachinedPart, fitMachinedRover } from "../contracts/machined-mount";
import { createMachinedPart } from "../contracts/machined-part";
import { DEFAULT_CUT, STOCK_BLANKS } from "../contracts/machining-spec";
import { buildCompleteFromZeroMotorAssembly } from "../contracts/motor-from-zero";
import { compileAssemblyToMujoco } from "../contracts/mujoco-compiler";
import {
  createChallengeStarter, createZeroBlankSandbox, extractSandboxBomSummary, loadSandboxMachineFromWorkspace, sandboxBomToCsv, saveSandboxMachineToWorkspace, updateSandboxNode,
} from "../contracts/sandbox-challenges";
import { packageKey } from "../contracts/twin-device";
import { parseWorkspace } from "../contracts/twin-simulation";
import { buildFourWheelRoverTemplate } from "../contracts/universal-archetypes";
import { createPrimitivePartGroup, disposeGroupResources } from "../src/components/primitive-part-mesh";
import { createImportedPhysics } from "../src/lib/imported-physics-core";
import { compileImportedModel } from "../src/lib/imported-physics-model";
import { cuttingMachine } from "./cnc-cut-fixture";

const draft = buildCompleteFromZeroMotorAssembly();
const program = "G21 G90 G17\nG1 X36 Y30 F600\nG1 Z-3 F120";
const machine = cuttingMachine();

// 合成高度场，按实际工件网格取样，独立验证下游几何与用量。
function cut(light = false, name = "仪器安装板") {
  const stockKey = light ? STOCK_BLANKS.find(s => s.thicknessMm === 6 && s.material.name === "聚甲醛")!.key : DEFAULT_CUT.stockKey;
  const heightsMm = Array.from({ length: 150 * 120 }, (_, i) => {
    const x = i % 150, y = Math.floor(i / 150);
    return light ? (i === 0 ? 0 : -3) : x >= 65 && x < 85 && y >= 50 && y < 70 ? -3 : 0;
  });
  const { workspace } = configureMachining(machine.workspace, machine.layout, "cnc", { ...DEFAULT_CUT, stockKey });
  return createMachinedPart(workspace, name, {
    ...DEFAULT_CUT, stockKey, machineKey: machine.cncKey, layoutId: machine.layout.id, resourceId: "cnc", program, heightsMm,
  });
}

describe("CNC 成品装入下游机器", () => {
  it("自由拼装只列真实材料和单件净质量，导出的成品行可以重新入库", () => {
    const { workspace, partKey } = cut(true);
    const { workspace: ws, assembly } = mountMachinedPart(workspace, partKey, createZeroBlankSandbox());
    const part = ws.packages.find(p => packageKey(p) === partKey)!;
    const mass = part.parameters!.massKg;
    if (mass.status !== "derived") throw new Error("加工件未记录净重");
    expect(estimatePartMassAndCost(part).massKg).toBe(mass.value);
    const rows = extractSandboxBomSummary(ws, assembly);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ shapeLabel: "聚甲醛 CNC 加工件", netMassKg: mass.value, quantity: 1 });
    const csv = sandboxBomToCsv(rows);
    expect(csv).toContain("单件净重(g)");
    expect(csv).toContain("19.036");
    expect(parseMaterialTable(csv)[0]).toMatchObject({ model: part.model, quantity: 1 });
  });

  it("长型号成品作为基准件放置时，只缩短显示标签，保留完整修订身份", () => {
    const { workspace, partKey } = cut(false, "工件".repeat(80));
    const mounted = mountMachinedPart(workspace, partKey, createZeroBlankSandbox());
    expect(mounted.assembly.nodes[0]).toMatchObject({ packageKey: partKey, parent: null });
    expect(mounted.assembly.nodes[0].label).toHaveLength(120);
  });

  it("成品网格以板中心为原点，保留槽底高度", () => {
    const { workspace, partKey } = cut();
    const group = createPrimitivePartGroup(workspace.packages.find(p => packageKey(p) === partKey));
    group.updateMatrixWorld(true);
    const top = (x: number) => new Raycaster(new Vector3(x, 0.25, 30), new Vector3(0, 0, -1))
      .intersectObject(group)[0]?.point.z;
    expect(top(0.25)).toBeCloseTo(2);
    expect(top(-35)).toBeCloseTo(5);
    expect(top(38)).toBeUndefined();
    disposeGroupResources(group);
  });

  it("从导入工程选择同一修订实装到空闲安装点，锁定加工形状，重复安装须改选位置", () => {
    const { workspace, partKey } = cut();
    const imported = parseWorkspace(JSON.parse(JSON.stringify(workspace)));
    const beam = createChallengeStarter("level-1-axis");
    const mounted = mountMachinedPart(imported, partKey, beam, "axis_base");
    expect(mounted.assembly.nodes.at(-1)?.packageKey).toBe(partKey);
    expect(() => mountMachinedPart(imported, partKey, mounted, "axis_base")).toThrow(/占用/);
    expect(() => updateSandboxNode(mounted.workspace, mounted.assembly, mounted.addedNodeId, { massKg: 3 })).toThrow(/加工/);
    expect(() => mountMachinedPart(imported, machine.cncKey, beam, "axis_base")).toThrow(/加工/);
    expect(beam.assembly.nodes).toHaveLength(1);
  });

  it("四驱车装入成品后保存和复开，MuJoCo 实际质量差等于成品净重且仍可行驶", async () => {
    const { workspace, partKey } = cut(true);
    const base = buildFourWheelRoverTemplate();
    const original = saveSandboxMachineToWorkspace(workspace, base.workspace, base.assembly);
    const fitted = fitMachinedRover(original.workspace, partKey, draft);
    expect(fitted.workspace.mechanisms).toHaveLength(3);
    expect(fitted.workspace.mechanisms![0]).toEqual(original.savedAssembly);
    expect(fitted.workspace.mechanisms![1].nodes).toEqual(draft.assembly.nodes);
    const saved = parseWorkspace(JSON.parse(JSON.stringify(fitted.workspace)));
    const opened = loadSandboxMachineFromWorkspace(saved, fitted.savedAssembly.id);
    const item = opened.assembly.nodes.find(n => n.packageKey === partKey)!;
    expect(item.parent).toEqual({ node: "top_deck", mount: "top" });
    const positions = solveArticulatedAssembly(opened.workspace, opened.assembly).nodes;
    const z = (id: string) => positions.find(n => n.id === id)!.assembledPosMm[2];
    expect(z(item.id) - z("top_deck")).toBeCloseTo(6);
    expect(extractSandboxBomSummary(opened.workspace, opened.assembly).find(r => r.packageKey === partKey))
      .toMatchObject({ quantity: 1, nodeIds: [item.id] });
    const mj = await loadMujoco({ wasmBinary: await readFile(new URL(import.meta.resolve("@mujoco/mujoco/mujoco.wasm"))) });
    async function drive({ workspace, assembly }: typeof base) {
      const trial = compileAssemblyToMujoco(workspace, assembly, { arena: "flat_ramp" });
      const model = await compileImportedModel(mj, trial.bundle);
      try {
        const frames = createImportedPhysics(mj, model).run(trial.recommendedRun);
        return { mass: mj.mj_getTotalmass(model), distance: frames.at(-1)!.pointM[0] - frames[0].pointM[0] };
      } finally { model.delete(); }
    }
    const before = await drive(base), after = await drive(opened);
    const net = opened.workspace.packages.find(p => packageKey(p) === partKey)!.parameters!.massKg;
    if (net.status === "pending") throw new Error("成品缺少净重");
    expect(Number(net.value)).toBeLessThan(0.02);
    expect(after.mass - before.mass).toBeCloseTo(Number(net.value), 10);
    expect(before.distance).toBeGreaterThan(0.42);
    expect(after.distance).toBeGreaterThan(0.42);
    expect(after.distance).not.toBeCloseTo(before.distance, 8);
  }, 20_000);
});
