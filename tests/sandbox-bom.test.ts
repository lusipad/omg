import { describe, expect, it } from "vitest";
import { getDeviceParts, partsBomToCsv, rollupDeviceParts } from "../contracts/device-composition";
import { mergeImportedMaterials } from "../contracts/import-apply";
import { matchMaterials, parseMaterialTable } from "../contracts/material-import";
import {
  createChallengeStarter,
  createZeroBlankSandbox,
  extractSandboxBomSummary,
  placeRootBlockInSandbox,
  sandboxBomToCsv,
  saveSandboxMachineToWorkspace,
  updateSandboxNode,
} from "../contracts/sandbox-challenges";
import { packageKey } from "../contracts/twin-device";
import { emptyWorkspace, parseWorkspace } from "../contracts/twin-simulation";
import { parseImportText } from "../contracts/workbench-import";
import { importMaterialRows, inspectWorkbenchText, materialImportWorkspace } from "../src/lib/workbench-import";
import { DEFAULT_PMSM_SELECTION, resolvePmsmFeedAxis } from "../src/lib/pmsm-feed-journey";

describe("装配 BOM 与工程物料", () => {
  const { workspace, assembly } = createChallengeStarter("level-1-axis");
  const base = assembly.nodes[0];
  const repeated = {
    ...assembly,
    nodes: [base, { ...base, id: "second", parent: { node: base.id, mount: "top" } }],
  };

  it("电机选件与展开用量分开导出，换转子后保留型号和一对轴承", () => {
    const motor = resolvePmsmFeedAxis({ ...DEFAULT_PMSM_SELECTION, rotor: "R40-HI" });
    const parts = getDeviceParts(motor.motorPackage);
    const rows = parseMaterialTable(partsBomToCsv(parts));
    expect(rows.map(row => [row.model, row.quantity])).toEqual([["S40-STD", 1], ["R40-HI", 1], ["B08-STD", 2]]);
    const leaves = rollupDeviceParts(motor.workspace.packages, parts);
    expect(leaves.leafQuantity).toBe("70");
    expect(parseMaterialTable(partsBomToCsv(leaves.rows)).reduce((n, row) => n + row.quantity, 0)).toBe(70);
  });

  it("同修订合并用量，单独改第二处后区分修订，CSV 回导到对应的两个设备包", () => {
    expect(extractSandboxBomSummary(workspace, repeated)).toMatchObject([
      { quantity: 2, nodeIds: [base.id, "second"] },
    ]);
    const changed = updateSandboxNode(workspace, repeated, "second", { massKg: 2 });
    const rows = extractSandboxBomSummary(changed.workspace, changed.assembly);
    expect(rows.map(row => row.nodeIds)).toEqual([[base.id], ["second"]]);
    expect(rows[0].model).toBe(rows[1].model);
    expect(rows[0].revision).not.toBe(rows[1].revision);
    const parsed = parseImportText(sandboxBomToCsv(rows), "装配-bom.csv");
    if (parsed.kind !== "materials") throw new Error("应识别为工程物料表");
    const merged = mergeImportedMaterials(changed.workspace, parsed.rows);
    const restored = parseWorkspace(JSON.parse(JSON.stringify(merged)));
    expect(restored.catalog?.materials).toMatchObject(rows.map(row => ({
      manufacturer: row.manufacturer, model: row.model, revision: row.revision,
      quantity: 1, unit: "件", binding: { kind: "device", key: row.packageKey },
    })));
    expect(mergeImportedMaterials(restored, parsed.rows).catalog?.materials).toHaveLength(2);
    expect(matchMaterials(parsed.rows, workspace)[1].binding).toBeUndefined();
  });

  it("导出保留名称、安装位置、引号与逗号，并沿用部件汇总表的公式转义", () => {
    const [row] = extractSandboxBomSummary(workspace, repeated);
    const [material] = parseMaterialTable(sandboxBomToCsv([{
      ...row, manufacturer: '=SUM(1,2)', model: '主梁, "A"',
    }]));
    expect(material).toMatchObject({ manufacturer: "'=SUM(1,2)", model: '主梁, "A"', quantity: 2 });
    expect(material.name).toBeTruthy();
    expect(material.notes).toContain(base.id + " / second");
  });

  it("设备修订参与行标识，缺少该修订时保持待匹配", () => {
    const pkg = workspace.packages.find(item => packageKey(item) === base.packageKey)!;
    const table = (revision: string) => parseMaterialTable(
      `名称,数量,品牌,型号,设备修订\n底座,1,${pkg.manufacturer},${pkg.model},${revision}`,
    )[0];
    const a = table(pkg.revision), b = table("other");
    expect(a.id).not.toBe(b.id);
    expect(matchMaterials([a, b], workspace).map(row => row.binding?.key)).toEqual([base.packageKey, undefined]);
  });

  it("不同作品各自修改同一款基件时避开工程中已占用的修订", () => {
    const blank = createZeroBlankSandbox();
    const beam = placeRootBlockInSandbox(blank.workspace, blank.assembly, "beam_2080");
    const first = updateSandboxNode(beam.workspace, beam.assembly, beam.addedNodeId, { primaryLengthMm: 480 });
    const project = saveSandboxMachineToWorkspace(emptyWorkspace(), first.workspace, first.assembly).workspace;
    const second = updateSandboxNode(beam.workspace, beam.assembly, beam.addedNodeId, { primaryLengthMm: 620 }, project.packages);
    const both = saveSandboxMachineToWorkspace(project, second.workspace, second.assembly).workspace;
    expect(both.mechanisms).toHaveLength(2);
    expect(both.packages.map(p => p.primitive)).toMatchObject([{ lengthMm: 480 }, { lengthMm: 620 }]);
  });

  it("预览入库保留以减号开头的型号，下载时才防止表格执行公式", () => {
    const pkg = { ...workspace.packages[0], model: "-A01" };
    const alternate = { ...pkg, model: "'-A01" };
    const row = { ...extractSandboxBomSummary(workspace, assembly)[0], model: pkg.model, packageKey: packageKey(pkg) };
    const parsed = parseMaterialTable(sandboxBomToCsv([row], "preview"));
    expect(matchMaterials(parsed, { ...workspace, packages: [pkg, alternate] })[0].binding?.key).toBe(packageKey(pkg));
    const downloaded = parseMaterialTable(sandboxBomToCsv([row]));
    expect(downloaded[0].model).toBe("'-A01");
    expect(matchMaterials(downloaded, { ...workspace, packages: [pkg, alternate] })[0].binding).toBeUndefined();
  });

  it("从草稿预览时一并核对所用设备，外部 CSV 只导入资料，同修订冲突不覆盖原件", async () => {
    const host = emptyWorkspace();
    const csv = sandboxBomToCsv(extractSandboxBomSummary(workspace, assembly));
    const candidate = await inspectWorkbenchText(csv, "装配.csv", { bomPackages: workspace.packages });
    const external = await inspectWorkbenchText(csv, "装配.csv");
    if (candidate.kind !== "materials" || external.kind !== "materials") throw new Error("应识别为物料表");
    const preview = materialImportWorkspace(host, candidate);
    expect(host).toEqual(emptyWorkspace());
    expect(materialImportWorkspace(host, external)).toBe(host);
    const merged = mergeImportedMaterials(preview, importMaterialRows(candidate));
    expect(merged.catalog?.materials[0].binding?.key).toBe(base.packageKey);
    expect(materialImportWorkspace(merged, candidate)).toBe(merged);
    const conflict = { ...workspace.packages[0], source: { ...workspace.packages[0].source, title: "不同图纸" } };
    expect(() => materialImportWorkspace({ ...host, packages: [conflict] }, candidate)).toThrow(/不同内容/);
  });
});
