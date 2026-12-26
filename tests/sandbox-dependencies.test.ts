import { describe, expect, it } from "vitest";
import { partsBomToCsv, rollupDeviceParts } from "../contracts/device-composition";
import { matchMaterials, parseMaterialTable } from "../contracts/material-import";
import { encapsulateUserModule, snapModuleOntoAssembly } from "../contracts/machine-evolution";
import { inspectMechanicalAssembly, parseMechanicalAssembly } from "../contracts/mechanical-assembly";
import {
  createChallengeStarter,
  loadSandboxMachineFromWorkspace,
  saveSandboxMachineToWorkspace,
  updateSandboxNode,
} from "../contracts/sandbox-challenges";
import { packageKey, parseDevicePackage } from "../contracts/twin-device";
import { emptyWorkspace, installPackage, parseWorkspace } from "../contracts/twin-simulation";

const host = createChallengeStarter("level-1-axis");
const identity = {
  schemaVersion: 1, manufacturer: "测试", revision: "R1", ports: [], rules: [],
  source: { kind: "local", title: "夹具装配图", locator: "图一", excerpt: "每个支架用四个螺栓", url: "" },
};
const bolt = parseDevicePackage({ ...identity, model: "螺栓", composition: { kind: "leaf" } });
const frame = parseDevicePackage({
  ...host.workspace.packages[0], model: "支架",
  composition: { kind: "assembly", parts: [{ id: "bolts", label: "螺栓", quantity: 4, packageKey: packageKey(bolt) }] },
});
const fixture = parseDevicePackage({
  ...identity, model: "夹具",
  mechanics: { kind: "assembly", assembly: {
    ...host.assembly, nodes: [{ id: "axis_base", packageKey: packageKey(frame), parent: null }],
  } },
});
const assembly = parseMechanicalAssembly({
  ...host.assembly, nodes: [{ id: "fixture", packageKey: packageKey(fixture), parent: null }],
  output: { node: "fixture", mount: "out" },
});
const workspace = { ...host.workspace, packages: [fixture, frame, bolt, ...host.workspace.packages] };

describe("造物台跨层装配的 BOM 依赖", () => {
  it("保存、载入只携带引用的机械子装配和物料修订", () => {
    const saved = saveSandboxMachineToWorkspace(emptyWorkspace(), workspace, assembly);
    expect(saved.workspace.packages).toEqual([fixture, frame, bolt]);
    const opened = loadSandboxMachineFromWorkspace(saved.workspace, saved.savedAssembly.id);
    expect(opened.workspace.packages).toEqual([fixture, frame, bolt]);
    expect(inspectMechanicalAssembly(opened.workspace, opened.assembly)).toEqual([]);
  });

  it("载入专业装配时保留封装夹具引用的 BOM 行，不夹带无关物料和模型", () => {
    const row = { id: "jig", name: "夹具", quantity: 1, binding: { kind: "device", key: packageKey(fixture) } };
    const model = { id: "a".repeat(64), name: "其他模型", entry: "other.xml" };
    const project = parseWorkspace({
      ...workspace,
      mechanisms: [{ ...assembly, nodes: [{ ...assembly.nodes[0], materialId: row.id }] }],
      catalog: { models: [model], materials: [row, { ...row, id: "spare" }] },
    });
    const opened = loadSandboxMachineFromWorkspace(project, assembly.id);
    expect(inspectMechanicalAssembly(opened.workspace, opened.assembly)).toEqual([]);
    expect(opened.workspace.catalog).toEqual({ models: [], materials: [row] });
    expect(project.catalog?.materials).toHaveLength(2);

    const mismatch = { ...row, binding: { kind: "physics", key: model.id } };
    const invalid = parseWorkspace({ ...project, catalog: { models: [model], materials: [mismatch] } });
    const draft = loadSandboxMachineFromWorkspace(invalid, assembly.id);
    expect(inspectMechanicalAssembly(parseWorkspace(draft.workspace), draft.assembly).join(" ")).toContain("须绑定");
    expect(invalid.catalog?.materials).toEqual([mismatch]);
  });

  it("调整基本件尺寸保留原有子件，解除旧修订的 BOM 关联而不改写宿主清单", () => {
    const row = { id: "frame", name: "支架", quantity: 1, binding: { kind: "device", key: packageKey(frame) } };
    const project = parseWorkspace({
      ...workspace, catalog: { models: [], materials: [row] },
      mechanisms: [{ ...host.assembly, nodes: [{ ...host.assembly.nodes[0], packageKey: packageKey(frame), materialId: row.id }] }],
    });
    const opened = loadSandboxMachineFromWorkspace(project, host.assembly.id);
    const unchanged = updateSandboxNode(opened.workspace, opened.assembly, "axis_base", { primaryLengthMm: 380 });
    expect(unchanged.assembly.nodes[0].materialId).toBe(row.id);
    const edited = updateSandboxNode(opened.workspace, opened.assembly, "axis_base", { primaryLengthMm: 450 });
    const node = edited.assembly.nodes[0];
    expect(node.packageKey).not.toBe(packageKey(frame));
    expect(node.materialId).toBeUndefined();
    expect(inspectMechanicalAssembly(edited.workspace, edited.assembly)).toEqual([]);
    expect(rollupDeviceParts(edited.workspace.packages, [{ packageKey: node.packageKey, quantity: 1 }]).leafQuantity).toBe("4");
    expect(project.catalog?.materials).toEqual([row]);
    expect(project.mechanisms?.[0].nodes[0].materialId).toBe(row.id);
  });

  it("封装不带走源工程 BOM 行，同一模块挂载两次按两套累计", () => {
    const row = { id: "jig", name: "夹具", quantity: 1, binding: { kind: "device" as const, key: packageKey(fixture) } };
    const source = { ...assembly, nodes: [{ ...assembly.nodes[0], materialId: row.id }] };
    const project = { ...workspace, catalog: { models: [], materials: [row] } };
    const module = encapsulateUserModule(project, source, "我的夹具");
    expect(inspectMechanicalAssembly(module.workspace, module.assembly)).toEqual([]);
    expect(source.nodes[0].materialId).toBe(row.id);
    expect(inspectMechanicalAssembly(project, source)).toEqual([]);
    expect(module.workspace.packages).toEqual([fixture, frame, bolt]);
    const first = snapModuleOntoAssembly(host.workspace, host.assembly, module, "axis_base", "top");
    expect(inspectMechanicalAssembly(first.workspace, first.assembly)).toEqual([]);
    const second = snapModuleOntoAssembly(first.workspace, first.assembly, module, first.outputNodeId, "out");
    expect(inspectMechanicalAssembly(second.workspace, second.assembly)).toEqual([]);
    const roots = second.assembly.nodes.slice(1).map(node => ({ packageKey: node.packageKey, quantity: 1 }));
    const report = rollupDeviceParts(second.workspace.packages, roots);
    expect(report.leafQuantity).toBe("8");
    const rows = parseMaterialTable(partsBomToCsv(report.rows));
    expect(matchMaterials(rows, second.workspace)).toMatchObject([
      { model: "螺栓", quantity: 8, revision: "R1", binding: { key: packageKey(bolt) } },
    ]);
  });

  it("未补齐子件时保留缺口，已有同修订不同内容时拒绝混用", () => {
    const partial = saveSandboxMachineToWorkspace(emptyWorkspace(), { ...workspace, packages: [fixture, frame] }, assembly);
    const report = rollupDeviceParts(partial.workspace.packages, [{ packageKey: packageKey(fixture), quantity: 1 }]);
    expect(report.rows).toEqual([{ packageKey: packageKey(bolt), status: "missing", quantity: "4" }]);

    const conflict = installPackage(host.workspace, { ...bolt, composition: { kind: "leaf", note: "不同规格" } });
    expect(() => saveSandboxMachineToWorkspace(conflict, workspace, assembly)).toThrow(/不同内容/);
    expect(() => snapModuleOntoAssembly(conflict, host.assembly, { workspace, assembly }, "axis_base", "top")).toThrow(/不同内容/);
    expect(conflict.packages).toHaveLength(2);
  });

  it("修改已存作品后可以保存新修订，原修订仍可复用", () => {
    const saved = saveSandboxMachineToWorkspace(emptyWorkspace(), host.workspace, host.assembly);
    const opened = loadSandboxMachineFromWorkspace(saved.workspace, saved.savedAssembly.id);
    const edited = updateSandboxNode(opened.workspace, opened.assembly, "axis_base", { primaryLengthMm: 450 });
    const updated = saveSandboxMachineToWorkspace(saved.workspace, edited.workspace, edited.assembly);
    expect(updated.workspace.packages).toHaveLength(2);
    expect(updated.workspace.mechanisms).toEqual([edited.assembly]);
    expect(loadSandboxMachineFromWorkspace(updated.workspace, saved.savedAssembly.id).workspace.packages[0].primitive)
      .toMatchObject({ lengthMm: 450 });
  });
});
