import type { MechanicalAssembly } from "./mechanical-assembly";
import { attachCustomPackageToSandbox, saveSandboxMachineToWorkspace } from "./sandbox-challenges";
import { packageKey } from "./twin-device";
import type { TwinWorkspace } from "./twin-simulation";
import { buildFourWheelRoverTemplate } from "./universal-archetypes";

type Draft = { workspace: TwinWorkspace; assembly: MechanicalAssembly };

// 成品修订已固定底面安装基准，不能为了贴合侧面而改写成品包。
export function machinedMountParents({ workspace, assembly }: Draft) {
  const catalog = new Map(workspace.packages.map(pkg => [packageKey(pkg), pkg]));
  const occupied = new Set(assembly.nodes.flatMap(n => n.parent?.mount === "top" ? [n.parent.node] : []));
  return assembly.nodes.filter(node => {
    const part = catalog.get(node.packageKey)?.mechanics;
    return !occupied.has(node.id) && part?.kind === "part" && part.outputs.some(out => out.id === "top");
  });
}

export function mountMachinedPart(project: TwinWorkspace, partKey: string, draft: Draft, parentId?: string) {
  const part = project.packages.find(p => packageKey(p) === partKey);
  if (!part?.machined) throw new Error("请选择工程库中的 CNC 加工成品。");
  if (draft.assembly.nodes.length && !machinedMountParents(draft).some(node => node.id === parentId)) {
    throw new Error("该顶面已被占用或不存在，请选择空闲安装面。");
  }
  const result = attachCustomPackageToSandbox(draft.workspace, draft.assembly, part, parentId, "top");
  if (result.assembly.nodes.at(-1)?.packageKey !== partKey) throw new Error("成品与画布中已有修订冲突，请核对来源。");
  return result;
}

export function fitMachinedRover(project: TwinWorkspace, partKey: string, draft?: Draft) {
  const mounted = mountMachinedPart(project, partKey, buildFourWheelRoverTemplate(), "top_deck");
  const withDraft = draft ? saveSandboxMachineToWorkspace(project, draft.workspace, draft.assembly, {
    asNewCopy: true, customName: `${draft.assembly.name.slice(0, 150)} · 草稿`,
  }).workspace : project;
  const saved = saveSandboxMachineToWorkspace(withDraft, mounted.workspace, mounted.assembly, {
    asNewCopy: true, customName: `四驱车 · ${mounted.assembly.nodes.at(-1)!.label}`,
  });
  return { ...saved, addedNodeId: mounted.addedNodeId };
}
