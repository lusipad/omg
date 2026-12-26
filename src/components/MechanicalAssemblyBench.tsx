import { lazy, Suspense, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, Box, Download, ExternalLink, Layers, PackagePlus, Pause, Play, Plus, Save, Trash2 } from "lucide-react";
import { nanoid } from "nanoid";
import {
  buildComposableFeedModuleTemplate,
  buildComposableMiloMillTemplate,
  mapSystemTraceFrameToCommands,
} from "@contracts/articulated-kinematics";
import {
  inspectMechanicalAssembly, MECHANICAL_LIMITS, parseMechanicalAssembly, resolveMechanicalAssembly,
  type MechanicalAssembly, type MechanicalBundle, type MechanicalPart, type ResolvedMechanicalAssembly,
} from "@contracts/mechanical-assembly";
import { evaluateSystemReadiness, type RuntimeTrace } from "@contracts/system-twin";
import { packageKey, type DevicePackage } from "@contracts/twin-device";
import { installPackage, parseWorkspace, type TwinWorkspace } from "@contracts/twin-simulation";
import { downloadJson } from "@/lib/download";
import { runSystemTwin } from "@/lib/system-twin-runtime";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import MechanicalPoseResults from "./MechanicalPoseResults";
import MechanicalBundleControls from "./MechanicalBundleControls";

const ArticulatedAssemblyViewport = lazy(() => import("./ArticulatedAssemblyViewport"));
const PrimitivePartCreator = lazy(() => import("./PrimitivePartCreator"));

type Props = {
  workspace: TwinWorkspace;
  assembly?: MechanicalAssembly;
  initialPackageKey?: string;
  trial?: boolean;
  onTrialReady?: (ready: boolean) => void;
  onSave: (a: MechanicalAssembly, revisedWorkspace?: TwinWorkspace) => void;
  onInstallBundle: (b: MechanicalBundle) => void;
  onSendToMujoco?: (a: MechanicalAssembly) => void | Promise<void>;
};
type Node = MechanicalAssembly["nodes"][number];
type EditNode = Node & { key: string };
type Draft = Omit<MechanicalAssembly, "nodes" | "commands"> & { nodes: EditNode[]; commands: Record<string, string> };
type Packages = Map<string, DevicePackage>;
type Run = { assembly: MechanicalAssembly; signature: string; basis: string; resolved: ResolvedMechanicalAssembly };
type CommandControl = { key: string; path: string; joint?: MechanicalPart["joint"]; inherited?: number };
const selectClass = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm";
const describe = (pkg: DevicePackage) => `${pkg.manufacturer} · ${pkg.model} · ${pkg.revision}`;
const message = (cause: unknown) => cause instanceof Error ? cause.message : "机械装配操作失败，请核对输入。";
const nodeKey = () => "@" + nanoid();

function mounts(pkg?: DevicePackage): string[] {
  const m = pkg?.mechanics;
  return m?.kind === "assembly" ? ["out"] : m?.kind === "part" ? m.outputs.map(p => p.id) : [];
}
function chooseMount(pkg?: DevicePackage, preferred = "") {
  const options = mounts(pkg);
  return options.includes(preferred) ? preferred : options.length === 1 ? options[0] : "";
}
function nodeOf(d: Draft, ref: string) {
  return d.nodes.find(n => n.key === ref) ?? (ref.startsWith("!") ? d.nodes.find(n => n.id === ref.slice(1)) : undefined);
}
const idOf = (d: Draft, ref: string) => nodeOf(d, ref)?.id ?? ref.replace(/^!/, "");
function remapPath(path: string, translate: (id: string) => string) {
  const split = path.indexOf("/");
  return split < 0 ? translate(path) : translate(path.slice(0, split)) + path.slice(split);
}
function draftOf(source: MechanicalAssembly | undefined, seed: string | undefined, packages: Packages): Draft {
  if (!source) {
    const root = { key: nodeKey(), id: "node1", packageKey: seed ?? "", parent: null };
    return { schemaVersion: 1, kind: "mechanical-assembly", id: "mech-" + nanoid(), name: "新机械装配", nodes: [root],
      output: { node: root.key, mount: chooseMount(packages.get(root.packageKey)) }, commands: {} };
  }
  const keys = new Map(source.nodes.map(n => [n.id, nodeKey()]));
  const key = (id: string) => keys.get(id) ?? "!" + id;
  return {
    ...source,
    nodes: source.nodes.map(n => ({
      ...n,
      key: key(n.id),
      parent: n.parent && { ...n.parent, node: key(n.parent.node) },
      ...(n.coupledTo ? { coupledTo: { ...n.coupledTo, path: remapPath(n.coupledTo.path, key) } } : {}),
    })),
    ...(source.baseMobility ? { baseMobility: source.baseMobility } : {}),
    ...(source.closures ? {
      closures: source.closures.map((c) => ({ ...c, nodeA: key(c.nodeA), nodeB: key(c.nodeB) })),
    } : {}),
    output: { ...source.output, node: key(source.output.node) },
    commands: Object.fromEntries(Object.entries(source.commands).map(([path, v]) => [remapPath(path, key), String(v)])),
  };
}
function definition(d: Draft): MechanicalAssembly {
  const commands: Record<string, number> = {};
  for (const [key, text] of Object.entries(d.commands)) {
    if (!text.trim()) continue;
    const path = remapPath(key, ref => idOf(d, ref)), value = Number(text);
    if (!Number.isFinite(value)) throw new Error(`关节 ${path} 的指令需要有限数值。`);
    commands[path] = value;
  }
  return parseMechanicalAssembly({
    schemaVersion: 1,
    kind: d.kind,
    id: d.id,
    name: d.name,
    commands,
    ...(d.baseMobility ? { baseMobility: d.baseMobility } : {}),
    ...(d.closures?.length ? {
      closures: d.closures.map((c) => ({ ...c, nodeA: idOf(d, c.nodeA), nodeB: idOf(d, c.nodeB) })),
    } : {}),
    nodes: d.nodes.map((n) => ({
      id: n.id,
      packageKey: n.packageKey,
      parent: n.parent && { ...n.parent, node: idOf(d, n.parent.node) },
      ...(n.materialId ? { materialId: n.materialId } : {}),
      ...(n.label ? { label: n.label } : {}),
      ...(n.explodeStep !== undefined ? { explodeStep: n.explodeStep } : {}),
      ...(n.explodeVectorMm ? { explodeVectorMm: n.explodeVectorMm } : {}),
      ...(n.jointMode ? { jointMode: n.jointMode } : {}),
      ...(n.thruster ? { thruster: n.thruster } : {}),
      ...(n.coupledTo ? { coupledTo: { ...n.coupledTo, path: remapPath(n.coupledTo.path, (ref) => idOf(d, ref)) } } : {}),
    })),
    output: { ...d.output, node: idOf(d, d.output.node) },
  });
}
function signature(a?: MechanicalAssembly) {
  return a
    ? JSON.stringify([
        a.id,
        a.name,
        a.baseMobility,
        a.closures,
        a.nodes.map((n) => [n.id, n.packageKey, n.parent?.node, n.parent?.mount, n.materialId, n.label, n.explodeStep, n.explodeVectorMm, n.jointMode, n.thruster, n.coupledTo]),
        a.output.node,
        a.output.mount,
        Object.entries(a.commands).sort(([x], [y]) => x.localeCompare(y)),
      ])
    : null;
}
function dependencies(ws: TwinWorkspace, a: MechanicalAssembly, packages: Packages) {
  const queue = [...a.nodes], parts = new Map<string, DevicePackage["mechanics"]>(), rows = new Set<string>();
  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    if (n.materialId) rows.add(n.materialId);
    if (parts.has(n.packageKey)) continue;
    const m = packages.get(n.packageKey)?.mechanics;
    parts.set(n.packageKey, m);
    if (m?.kind === "assembly") queue.push(...m.assembly.nodes);
  }
  return JSON.stringify([[...parts], (ws.catalog?.materials ?? []).filter(r => rows.has(r.id)).map(r => [r.id, r.name, r.quantity, r.unit, r.binding])]);
}
function packageControls(nodes: EditNode[], ws: TwinWorkspace, packages: Packages): CommandControl[] {
  type Slot = { path: string; part: MechanicalPart; value: number };
  const cache = new Map<string, Slot[]>(), controls: CommandControl[] = [];
  let expanded = 0;
  for (const node of nodes) {
    if (expanded >= MECHANICAL_LIMITS.expandedNodes) break;
    let slots = cache.get(node.packageKey);
    if (!slots) {
      const m = packages.get(node.packageKey)?.mechanics;
      if (m?.kind === "part") slots = [{ path: "", part: m, value: 0 }];
      else if (m?.kind === "assembly") {
        // A sibling's incomplete mount or nonzero minimum must not hide this reusable package's inputs.
        try { slots = resolveMechanicalAssembly(ws, m.assembly).nodes; }
        catch { slots = []; }
      } else slots = [];
      cache.set(node.packageKey, slots);
    }
    for (const slot of slots) {
      if (++expanded > MECHANICAL_LIMITS.expandedNodes) break;
      if (slot.part.joint.type === "fixed") continue;
      const suffix = slot.path ? "/" + slot.path : "";
      controls.push({ key: node.key + suffix, path: node.id + suffix, joint: slot.part.joint, inherited: slot.value });
    }
  }
  return controls;
}
function children(d: Draft, key: string) {
  return d.nodes.filter(n => n.parent?.node === key || (n.parent?.node.startsWith("!") && nodeOf(d, n.parent.node)?.key === key));
}
function canMoveUp(d: Draft, child: EditNode) {
  const parent = child.parent && nodeOf(d, child.parent.node);
  return !!parent && parent.key !== child.key && !(parent.parent && nodeOf(d, parent.parent.node)?.key === child.key)
    && children(d, parent.key).length === 1 && children(d, child.key).length <= 1;
}
function moveUp(d: Draft, child: EditNode, packages: Packages): Draft {
  if (!child.parent || !canMoveUp(d, child)) return d;
  const parent = nodeOf(d, child.parent.node)!, next = children(d, child.key)[0];
  const atEnd = !next && nodeOf(d, d.output.node)?.key === child.key;
  const oldParentMount = child.parent.mount;
  const childMount = chooseMount(packages.get(child.packageKey), next?.parent?.mount ?? (atEnd ? d.output.mount : ""));
  const nodes = d.nodes.map(n => {
    if (n.key === parent.key) return { ...child, parent: parent.parent };
    if (n.key === child.key) return { ...parent, parent: { node: child.key, mount: childMount } };
    if (n.key === next?.key) return { ...n, parent: { node: parent.key, mount: oldParentMount } };
    return n;
  });
  return { ...d, nodes, output: atEnd ? { node: parent.key, mount: oldParentMount } : d.output };
}
function fresh(assembly: MechanicalAssembly | undefined, seed: string | undefined, packages: Packages) {
  return { draft: draftOf(assembly, seed, packages), seen: signature(assembly), seed, submitted: null as string | null,
    run: null as Run | null, error: "", notice: "" };
}

export default function MechanicalAssemblyBench({
  workspace,
  assembly,
  initialPackageKey,
  trial = false,
  onTrialReady,
  onSave,
  onInstallBundle,
  onSendToMujoco,
}: Props) {
  const packages = useMemo(() => new Map(workspace.packages.map(p => [packageKey(p), p])), [workspace.packages]);
  const available = useMemo(() => workspace.packages.filter(p => p.mechanics), [workspace.packages]);
  const seed = assembly ? undefined : initialPackageKey;
  const [state, setState] = useState(() => fresh(assembly, seed, packages));
  const incoming = signature(assembly);
  if (state.seen !== incoming || state.seed !== seed) {
    if (assembly?.id === state.draft.id && incoming === state.submitted) setState({ ...state, seen: incoming, seed, submitted: null });
    else setState(fresh(assembly, seed, packages));
  }

  const inspector = useRef<HTMLElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const treeOptionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [showAllNodes, setShowAllNodes] = useState(false);
  const [driveSystemId, setDriveSystemId] = useState(() => workspace.systems?.[0]?.id ?? "");
  const [systemTrace, setSystemTrace] = useState<RuntimeTrace | null>(null);
  const [systemFrameIdx, setSystemFrameIdx] = useState(0);
  const [systemPlaying, setSystemPlaying] = useState(false);
  const [systemBusy, setSystemBusy] = useState(false);
  const traceAbort = useRef<AbortController | null>(null);

  const d = state.draft;
  const empty = d.nodes.length === 1 && !d.nodes[0].packageKey;
  const checked = useMemo(() => {
    try { const a = definition(d); return { a, issues: inspectMechanicalAssembly(workspace, a) }; }
    catch (e) { return { a: null, issues: [message(e)] }; }
  }, [d, workspace]);

  const pendingEdits = signature(checked.a ?? undefined) !== incoming;
  useEffect(() => {
    onTrialReady?.(Boolean(!pendingEdits && checked.a && checked.issues.length === 0));
  }, [onTrialReady, checked.a, checked.issues.length, pendingEdits]);

  useEffect(() => () => { traceAbort.current?.abort(); }, []);

  useEffect(() => {
    if (!systemPlaying || !systemTrace || systemTrace.frames.length < 2) return;
    const timer = window.setInterval(() => {
      setSystemFrameIdx((prev) => {
        if (prev + 4 >= systemTrace.frames.length - 1) {
          setSystemPlaying(false);
          return systemTrace.frames.length - 1;
        }
        return prev + 4;
      });
    }, 35);
    return () => window.clearInterval(timer);
  }, [systemPlaying, systemTrace]);

  const known = useMemo(() => packageControls(d.nodes, workspace, packages), [d.nodes, workspace, packages]);
  const controls = useMemo(() => {
    const entries = new Map(known.map(c => [c.key, c]));
    for (const key of Object.keys(d.commands)) if (!entries.has(key)) {
      entries.set(key, { key, path: remapPath(key, ref => idOf(d, ref)) });
    }
    return [...entries.values()];
  }, [known, d]);
  const basis = useMemo(() => state.run ? dependencies(workspace, state.run.assembly, packages) : "", [workspace, packages, state.run]);
  const run = state.run && checked.a && !checked.issues.length && state.run.signature === signature(checked.a) && state.run.basis === basis ? state.run : null;
  useEffect(() => {
    if (run) result.current?.scrollIntoView({ block: "start" });
  }, [run]);
  const materials = workspace.catalog?.materials ?? [];
  const endNode = nodeOf(d, d.output.node), endPorts = mounts(endNode && packages.get(endNode.packageKey));

  const previewAssembly = useMemo<MechanicalAssembly | null>(() => {
    if (checked.a && d.nodes.every(n => n.packageKey)) return checked.a;
    const validNodes = d.nodes.filter((n) => Boolean(n.packageKey));
    if (!validNodes.length) return null;
    try {
      const idSet = new Set(validNodes.map((n) => idOf(d, n.key)));
      const fallbackOutNode = idSet.has(idOf(d, d.output.node)) ? idOf(d, d.output.node) : validNodes[0].id;
      const outPkg = packages.get(validNodes.find((n) => n.id === fallbackOutNode)?.packageKey ?? "");
      const outMount = d.output.mount || mounts(outPkg)[0] || "out";
      return {
        schemaVersion: 1,
        kind: "mechanical-assembly",
        id: d.id,
        name: d.name,
        nodes: validNodes.map((n) => ({
          id: n.id,
          packageKey: n.packageKey,
          parent: n.parent && idSet.has(idOf(d, n.parent.node))
            ? { node: idOf(d, n.parent.node), mount: n.parent.mount || mounts(packages.get(nodeOf(d, n.parent.node)?.packageKey ?? ""))[0] || "out" }
            : null,
          ...(n.label ? { label: n.label } : {}),
          ...(n.explodeStep !== undefined ? { explodeStep: n.explodeStep } : {}),
          ...(n.explodeVectorMm ? { explodeVectorMm: n.explodeVectorMm } : {}),
          ...(n.coupledTo ? { coupledTo: { ...n.coupledTo, path: remapPath(n.coupledTo.path, (ref) => idOf(d, ref)) } } : {}),
        })),
        output: { node: fallbackOutNode, mount: outMount },
        commands: {},
      };
    } catch {
      return null;
    }
  }, [checked.a, d, packages]);

  const activeSystems = workspace.systems ?? [];
  const selectedSystem = activeSystems.find((s) => s.id === driveSystemId) ?? activeSystems[0];
  const drivenCommands = useMemo(() => {
    if (!systemTrace || !previewAssembly) return undefined;
    return mapSystemTraceFrameToCommands(previewAssembly, systemTrace.frames[systemFrameIdx]);
  }, [systemTrace, systemFrameIdx, previewAssembly]);

  function edit(next: Draft) { setState(old => ({ ...old, draft: next, error: "", notice: "" })); }
  function update(key: string, patch: Partial<EditNode>) { edit({ ...d, nodes: d.nodes.map(n => n.key === key ? { ...n, ...patch } : n) }); }
  function selectPackage(n: EditNode, pkgKey: string) {
    const pkg = packages.get(pkgKey);
    const nodes = d.nodes.map(other => {
      if (other.key === n.key) return { ...other, packageKey: pkgKey, materialId: undefined };
      if (other.parent && nodeOf(d, other.parent.node)?.key === n.key) return { ...other, parent: { node: n.key, mount: chooseMount(pkg, other.parent.mount) } };
      return other;
    });
    edit({ ...d, nodes, output: endNode?.key === n.key ? { node: n.key, mount: chooseMount(pkg, d.output.mount) } : d.output,
      commands: Object.fromEntries(Object.entries(d.commands).filter(([path]) => path !== n.key && !path.startsWith(n.key + "/"))) });
  }
  function add() {
    let i = 1; while (d.nodes.some(n => n.id === "node" + i)) i++;
    const parent = endNode ?? d.nodes.at(-1), key = nodeKey();
    const mountId = parent ? chooseMount(packages.get(parent.packageKey), endNode ? d.output.mount : "") : "";
    setSelectedNodeId("node" + i);
    setState(old => ({
      ...old,
      draft: {
        ...d,
        nodes: [...d.nodes, { key, id: "node" + i, packageKey: "", parent: parent ? { node: parent.key, mount: mountId } : null }],
        output: { node: key, mount: "" },
      },
      error: "",
      notice: parent ? `已在「${parent.label || parent.id}」${mountId ? `的安装点「${mountId}」` : ""}新增实例 node${i}，请选择设备包。` : `已新增实例 node${i}。`,
    }));
  }
  function addAtMount(parent: EditNode, mountId: string) {
    if (d.nodes.length >= MECHANICAL_LIMITS.nodes) return;
    let i = 1; while (d.nodes.some(n => n.id === "node" + i)) i++;
    const key = nodeKey();
    setSelectedNodeId("node" + i);
    setState(old => ({
      ...old,
      draft: {
        ...d,
        nodes: [...d.nodes, { key, id: "node" + i, packageKey: "", parent: { node: parent.key, mount: mountId } }],
        output: { node: key, mount: "" },
      },
      error: "",
      notice: `已在「${parent.label || parent.id}」安装面「${mountId}」追加新子件 node${i}，请为其指定设备包。`,
    }));
  }
  function remove(n: EditNode) {
    const nodes = d.nodes.filter(other => other.key !== n.key).map(other =>
      other.parent && nodeOf(d, other.parent.node)?.key === n.key ? { ...other, parent: { node: "!" + n.id, mount: other.parent.mount } } : other);
    const nextClosures = d.closures?.filter((c) => c.nodeA !== n.key && c.nodeB !== n.key);
    edit({ ...d, nodes, closures: nextClosures, output: endNode?.key === n.key ? { node: "!" + n.id, mount: d.output.mount } : d.output,
      commands: Object.fromEntries(Object.entries(d.commands).filter(([key]) => key !== n.key && !key.startsWith(n.key + "/"))) });
  }
  function submit(calculate: boolean) {
    try {
      const value = checked.a;
      if (!value) throw new Error(checked.issues[0] ?? "请核对装配定义。");
      const resolved = calculate ? resolveMechanicalAssembly(workspace, value) : null;
      onSave(value);
      const stamp = signature(value)!;
      setState(old => ({ ...old, submitted: stamp, error: "", notice: trial ? "已更新试用装配，可加入当前工程。" : "装配已保存。",
        run: resolved ? { assembly: value, signature: stamp, basis: dependencies(workspace, value, packages), resolved } : old.run }));
    } catch (e) { setState(old => ({ ...old, error: message(e), notice: "" })); }
  }

  function loadComposablePreset(kind: "mill" | "feed") {
    try {
      const tpl = kind === "mill" ? buildComposableMiloMillTemplate() : buildComposableFeedModuleTemplate(selectedSystem);
      let nextWs = parseWorkspace(workspace);
      for (const pkg of tpl.workspace.packages) {
        if (!nextWs.packages.some((existing) => packageKey(existing) === packageKey(pkg))) {
          nextWs = installPackage(nextWs, pkg);
        }
      }
      const nextMap = new Map(nextWs.packages.map((p) => [packageKey(p), p]));
      const nextAssembly = assembly?.id && assembly.id !== tpl.assembly.id
        ? { ...tpl.assembly, id: assembly.id }
        : tpl.assembly;
      const stamp = signature(nextAssembly)!;
      setSystemTrace(null);
      setSystemPlaying(false);
      setSelectedNodeId("");
      setState({
        draft: draftOf(nextAssembly, undefined, nextMap),
        seen: signature(assembly),
        seed,
        submitted: stamp,
        run: null,
        error: "",
        notice: `已载入「${nextAssembly.name}」及全部标准化基本件。`,
      });
      onSave(nextAssembly, nextWs);
    } catch (cause) {
      setState((old) => ({ ...old, error: message(cause), notice: "" }));
    }
  }

  function handlePrimitiveCreated(pkg: DevicePackage) {
    try {
      const bundle: MechanicalBundle = {
        schemaVersion: 1,
        kind: "mechanical-package",
        rootKey: packageKey(pkg),
        packages: [pkg],
      };
      onInstallBundle(bundle);
      const pkgKey = packageKey(pkg);
      const firstMount = mounts(pkg)[0] || "center";
      let i = 1;
      while (d.nodes.some((n) => n.id === "part" + i)) i++;
      const hasOnlyBlankRoot = d.nodes.length === 1 && !d.nodes[0].packageKey;
      if (hasOnlyBlankRoot) {
        const root = d.nodes[0];
        edit({
          ...d,
          nodes: [{ ...root, label: pkg.model, packageKey: pkgKey, parent: null }],
          output: { node: root.key, mount: firstMount },
        });
      } else {
        const key = nodeKey();
        const parent = endNode ?? d.nodes.at(-1);
        const parentMount = parent ? chooseMount(packages.get(parent.packageKey), d.output.mount) || mounts(packages.get(parent.packageKey))[0] || "" : "";
        edit({
          ...d,
          nodes: [
            ...d.nodes,
            {
              key,
              id: "part" + i,
              label: pkg.model,
              packageKey: pkgKey,
              parent: parent ? { node: parent.key, mount: parentMount } : null,
            },
          ],
          output: { node: key, mount: firstMount },
        });
      }
      setCreatorOpen(false);
    } catch (cause) {
      setState((old) => ({ ...old, error: message(cause), notice: "" }));
    }
  }

  async function runClosedLoopDrive() {
    if (!selectedSystem || systemBusy) return;
    const readiness = evaluateSystemReadiness(workspace, selectedSystem);
    if (!readiness.ready) {
      setState((old) => ({
        ...old,
        error: `闭环系统「${selectedSystem.name}」尚有待补全项：${[...readiness.pendingItems, ...readiness.blockingErrors][0] ?? ""}`,
      }));
      return;
    }
    traceAbort.current?.abort();
    const ctrl = new AbortController();
    traceAbort.current = ctrl;
    setSystemBusy(true);
    setState((old) => ({ ...old, error: "", notice: "" }));
    try {
      const nextTrace = await runSystemTwin(workspace, selectedSystem, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setSystemTrace(nextTrace);
      setSystemFrameIdx(0);
      setSystemPlaying(true);
    } catch (cause) {
      if (!ctrl.signal.aborted) {
        setState((old) => ({ ...old, error: message(cause) }));
      }
    } finally {
      if (!ctrl.signal.aborted) setSystemBusy(false);
    }
  }

  const treeRows = useMemo(() => {
    const byKey = new Map(d.nodes.map((n) => [n.key, n]));
    const childrenByParent = new Map<string, EditNode[]>();
    const roots: EditNode[] = [];
    for (const n of d.nodes) {
      const parentKey = n.parent ? nodeOf(d, n.parent.node)?.key : undefined;
      if (!parentKey || !byKey.has(parentKey)) roots.push(n);
      else {
        const list = childrenByParent.get(parentKey) ?? [];
        list.push(n);
        childrenByParent.set(parentKey, list);
      }
    }
    const ordered: Array<{ node: EditNode; depth: number }> = [];
    const visited = new Set<string>();
    function walk(node: EditNode, depth: number) {
      if (visited.has(node.key)) return;
      visited.add(node.key);
      ordered.push({ node, depth });
      for (const child of childrenByParent.get(node.key) ?? []) walk(child, depth + 1);
    }
    for (const root of roots) walk(root, 0);
    for (const n of d.nodes) if (!visited.has(n.key)) ordered.push({ node: n, depth: 0 });
    return ordered;
  }, [d]);

  const activeNode = d.nodes.find((n) => n.id === selectedNodeId.split("/")[0]) ?? d.nodes[0];

  function nodeMismatchSummary(n: EditNode) {
    const parent = n.parent ? nodeOf(d, n.parent.node) : undefined;
    const ports = mounts(parent && packages.get(parent.packageKey));
    const pkg = packages.get(n.packageKey);
    const items: string[] = [];
    if (!n.packageKey) items.push("尚未选择设备包");
    else if (!pkg?.mechanics) items.push(`设备包「${pkg ? describe(pkg) : n.packageKey}」缺少机械接口定义`);
    if (n.parent) {
      if (!parent || parent.key === n.key) items.push(`父实例「${idOf(d, n.parent.node) || "未指定"}」缺失或形成自环`);
      else if (!ports.length) items.push(`父实例「${parent.label || parent.id}」未声明对外安装点`);
      else if (!n.parent.mount || !ports.includes(n.parent.mount)) {
        items.push(
          n.parent.mount
            ? `父安装点「${n.parent.mount}」与「${parent.label || parent.id}」的接口（${ports.join("、")}）不匹配`
            : `尚未指定「${parent.label || parent.id}」的安装点（可选：${ports.join("、")}）`
        );
      }
    }
    return { parent, ports, pkg, items };
  }

  function handleTreeKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!treeRows.length) return;
    const currentIdx = Math.max(0, treeRows.findIndex(({ node }) => node.key === activeNode?.key));
    let nextIdx = -1;
    if (e.key === "ArrowDown") nextIdx = Math.min(treeRows.length - 1, currentIdx + 1);
    else if (e.key === "ArrowUp") nextIdx = Math.max(0, currentIdx - 1);
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = treeRows.length - 1;
    if (nextIdx >= 0 && nextIdx !== currentIdx) {
      e.preventDefault();
      const target = treeRows[nextIdx].node;
      setSelectedNodeId(target.id);
      treeOptionRefs.current.get(target.key)?.focus();
    }
  }

  function renderNodeEditor(n: EditNode) {
    const { parent, ports, pkg, items: mismatches } = nodeMismatchSummary(n);
    const myPorts = mounts(pkg);
    const next = children(d, n.key);
    const linkedRows = materials.filter(r => r.binding?.kind === "device" && r.binding.key === n.packageKey);
    const parentMissing = !!n.parent && (!parent || parent.key === n.key);
    const mountMismatch = !!n.parent && !!parent && parent.key !== n.key && (!n.parent.mount || !ports.includes(n.parent.mount));
    return <article key={n.key} aria-label={`机械实例 ${n.id}`} className="surface-inset min-w-0 space-y-3 break-words p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold">{n.label || n.id}</p>
          <p className="mono text-[11px] text-muted-foreground">实例标识：{n.id}</p>
        </div>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" disabled={!canMoveUp(d, n)} onClick={() => edit(moveUp(d, n, packages))}><ArrowUp />上移</Button>
          <Button size="sm" variant="ghost" disabled={next.length !== 1 || !canMoveUp(d, next[0])} onClick={() => edit(moveUp(d, next[0], packages))}><ArrowDown />下移</Button>
          <Button size="sm" variant="ghost" disabled={d.nodes.length === 1} onClick={() => remove(n)}><Trash2 />移除</Button>
        </div>
      </div>
      {mismatches.length > 0 && (
        <div role="alert" className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
          <p className="flex items-center gap-1.5 font-semibold text-amber-300">
            <AlertTriangle className="size-3.5 shrink-0" />
            接口不匹配或待补全（{mismatches.length} 项）
          </p>
          <ul className="list-disc space-y-0.5 pl-4 text-[11px] leading-5">
            {mismatches.map((msg, i) => <li key={i}>{msg}</li>)}
          </ul>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {mountMismatch && ports.length > 0 && ports.map(portId => (
              <Button key={portId} type="button" size="sm" variant="secondary" className="h-7 px-2 text-xs"
                onClick={() => update(n.key, { parent: { node: parent!.key, mount: portId } })}>
                改接到「{portId}」
              </Button>
            ))}
            {(parentMissing || (mountMismatch && ports.length === 0)) && (
              <Button type="button" size="sm" variant="secondary" className="h-7 px-2 text-xs"
                onClick={() => update(n.key, { parent: null })}>
                改回固定基底
              </Button>
            )}
            {n.packageKey && !pkg?.mechanics && available.length > 0 && (
              <Button type="button" size="sm" variant="secondary" className="h-7 px-2 text-xs"
                onClick={() => selectPackage(n, "")}>
                清空并重选设备包
              </Button>
            )}
          </div>
        </div>
      )}
      <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(7rem,0.7fr)_minmax(0,1.6fr)]">
        <label className="min-w-0"><span className="field-label">实例标识</span><Input value={n.id} maxLength={80} onChange={e => { setSelectedNodeId(e.target.value); update(n.key, { id: e.target.value }); }} /></label>
        <label className="min-w-0"><span className="field-label">设备包</span>
          <select aria-label="设备包" className={selectClass} value={n.packageKey} onChange={e => selectPackage(n, e.target.value)}>
            <option value="">选择机械零件或子装配</option>
            {n.packageKey && !pkg?.mechanics && <option value={n.packageKey}>{pkg ? describe(pkg) : n.packageKey}（机械接口待补）</option>}
            {available.map(p => <option value={packageKey(p)} key={packageKey(p)}>{describe(p)}{p.mechanics?.kind === "assembly" ? "（子装配）" : ""}</option>)}
          </select></label>
      </div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-3">
        <label className="min-w-0"><span className="field-label">父实例</span><select aria-label="父实例" className={selectClass} value={parent?.key ?? n.parent?.node ?? ""}
          onChange={e => { const target = nodeOf(d, e.target.value); update(n.key, { parent: target ? { node: target.key, mount: chooseMount(packages.get(target.packageKey), n.parent?.mount) } : null }); }}>
          <option value="">固定基底</option>
          {n.parent && (!parent || parent.key === n.key) && <option value={parent?.key ?? n.parent.node}>{idOf(d, n.parent.node) || "未指定"}（父实例待修复）</option>}
          {d.nodes.filter(p => p.key !== n.key).map(p => <option key={p.key} value={p.key}>{p.label || p.id}</option>)}
        </select></label>
        <label className="min-w-0"><span className="field-label">父安装点</span><select aria-label="父安装点" className={selectClass} disabled={!n.parent}
          value={n.parent?.mount ?? ""} onChange={e => { if (n.parent) update(n.key, { parent: { ...n.parent, mount: e.target.value } }); }}>
          <option value="">{n.parent ? "请选择安装点" : "固定基底"}</option>
          {n.parent?.mount && !ports.includes(n.parent.mount) && <option value={n.parent.mount}>{n.parent.mount}（待核对）</option>}
          {ports.map(id => <option key={id}>{id}</option>)}
        </select></label>
        <label className="min-w-0"><span className="field-label">BOM 物料（可选）</span><select aria-label="BOM 物料（可选）" className={selectClass} value={n.materialId ?? ""}
          onChange={e => update(n.key, { materialId: e.target.value || undefined })}>
          <option value="">不关联物料行</option>
          {n.materialId && !linkedRows.some(r => r.id === n.materialId) && <option value={n.materialId}>{materials.find(r => r.id === n.materialId)?.name ?? n.materialId}（绑定待核对）</option>}
          {linkedRows.map(r => <option value={r.id} key={r.id}>{r.name} · {r.quantity} {r.unit ?? "件"}{r.source && ` · ${r.source}`} · {r.id}</option>)}
        </select></label>
      </div>
      {myPorts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2 text-[11px]">
          <span className="text-muted-foreground">本件可用安装面：</span>
          {myPorts.map(portId => (
            <Button key={portId} type="button" size="sm" variant="outline" className="h-6 px-2 text-[11px]"
              disabled={d.nodes.length >= MECHANICAL_LIMITS.nodes}
              title={`在 ${n.label || n.id} 的「${portId}」安装面追加子件`}
              onClick={() => addAtMount(n, portId)}>
              <Plus className="size-3" />{portId}
            </Button>
          ))}
        </div>
      )}
    </article>;
  }

  const presets = !trial && <div className="grid gap-3 sm:grid-cols-2">
    {(["mill", "feed"] as const).map(kind => <button type="button" key={kind}
      className="surface-inset flex min-w-0 items-center gap-3 overflow-hidden text-left hover:border-primary"
      onClick={() => loadComposablePreset(kind)}>
      <img className="h-20 w-20 object-cover sm:w-24" alt="" src={`${import.meta.env.BASE_URL}studio/${kind === "mill" ? "mill" : "pmsm"}.webp`} />
      <span className="pr-2 text-sm font-semibold">{kind === "mill" ? "载入拼装式三轴铣床样板" : "载入单轴丝杠模组"}
        <span className="mt-1 block text-xs font-normal text-muted-foreground">{kind === "mill" ? "多轴联动与分解" : "丝杠传动与位移"}</span>
      </span>
    </button>)}
  </div>;
  const titleField = <label className="block min-w-0 flex-1"><span className="field-label">装配名称</span>
    <Input maxLength={160} value={d.name} onChange={e => edit({ ...d, name: e.target.value })} />
  </label>;
  const newPart = <Button size="sm" variant={empty ? "default" : "secondary"} onClick={() => setCreatorOpen(true)}>
    <PackagePlus />新建参数化基本件
  </Button>;

  return <section className="min-w-0 space-y-4" aria-label="机械装配编辑器">
    {empty && <section className="surface grid min-w-0 items-center gap-6 p-5 sm:p-7 lg:grid-cols-[1fr_1.25fr]" aria-label="机械装配设置">
      <div className="min-w-0 space-y-4">
        <h2 className="flex items-center gap-2 text-xl font-semibold"><Layers className="size-5 text-primary" />先选一个基件</h2>
        <p className="text-sm text-muted-foreground">从底座开始，后续零件通过安装点连接。</p>
        {titleField}
        {available.length > 0 && <label className="block"><span className="field-label">已有零件或子装配</span>
          <select aria-label="设备包" className={selectClass} value="" onChange={e => selectPackage(d.nodes[0], e.target.value)}>
            <option value="">选择机械零件或子装配</option>
            {available.map(p => <option key={packageKey(p)} value={packageKey(p)}>{describe(p)}</option>)}
          </select>
        </label>}
        {newPart}
      </div>
      {!trial && <div className="min-w-0 space-y-3">
        <h3 className="text-sm font-semibold">从现成结构开始</h3>
        {presets}
        <p className="text-xs leading-5 text-muted-foreground">载入后，样板和配套零件会一同保存到当前工程。</p>
      </div>}
    </section>}
    {!empty && activeSystems.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-background/50 px-3 py-2 text-xs">
          <span className="font-medium text-foreground">闭环驱动</span>
          <select
            aria-label="选择闭环系统驱动三维机构"
            className="h-8 max-w-full rounded border bg-background px-2 text-xs"
            value={selectedSystem?.id ?? ""}
            onChange={(e) => {
              setDriveSystemId(e.target.value);
              setSystemTrace(null);
              setSystemPlaying(false);
            }}
          >
            {activeSystems.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          <Button size="sm" variant="outline" disabled={systemBusy} onClick={() => void runClosedLoopDrive()}>
            <Play />
            {systemBusy ? "求解 Modelica 闭环中..." : "运行闭环轨迹"}
          </Button>
          {systemTrace && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setSystemPlaying((v) => !v)}>
                {systemPlaying ? <Pause /> : <Play />}
                {systemPlaying ? "暂停轨迹" : "继续回放"}
              </Button>
              <button
                type="button"
                className="text-primary hover:underline"
                onClick={() => { setSystemTrace(null); setSystemPlaying(false); }}
              >
                切回手动手轮控制
              </button>
            </>
          )}
        </div>
      )}

    {previewAssembly && (
      <Suspense fallback={<p role="status" className="surface p-4 text-xs text-muted-foreground">正在加载三维可动与爆炸视口…</p>}>
        <ArticulatedAssemblyViewport
          workspace={workspace}
          assembly={previewAssembly}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
          externalCommands={drivenCommands}
          externalStatusLabel={
            systemTrace
              ? `当前由闭环系统「${selectedSystem?.name}」实时驱动 · 帧 ${systemFrameIdx + 1}/${systemTrace.frames.length} · ${(systemTrace.frames[systemFrameIdx]?.timeMs ?? 0).toFixed(0)} ms`
              : undefined
          }
          onApplyCommands={(cmds) => {
            const nextCmds: Record<string, string> = { ...d.commands };
            for (const [path, val] of Object.entries(cmds)) {
              const k = remapPath(path, id => d.nodes.find(n => n.id === id)?.key ?? id);
              nextCmds[k] = String(Number(val.toFixed(3)));
            }
            setState(old => ({ ...old, draft: { ...d, commands: nextCmds }, error: "", notice: "已写入手轮指令，保存并计算后可核对位姿。" }));
          }}
        />
      </Suspense>
    )}


    {state.error && <p role="alert" className="break-words text-sm text-destructive">{state.error}</p>}
    {state.notice && <p role="status" className="text-sm text-primary">{state.notice}</p>}
    {!empty && <>
      <div className="surface flex flex-wrap items-center justify-between gap-3 p-3 sm:px-5">
        <div className="min-w-0">
          <button type="button" className="break-words text-sm font-medium hover:text-primary" onClick={() => {
            setShowAllNodes(false);
            inspector.current?.focus({ preventScroll: true });
            inspector.current?.scrollIntoView({ block: "start" });
          }}><Layers className="mr-2 inline size-4 text-primary" />编辑安装点 · {activeNode?.label || activeNode?.id}</button>
          <p className="mt-1 text-xs text-muted-foreground">{checked.issues.length ? "请先核对装配" : run ? "位姿已计算" : state.run ? "装配或指令已变化，请重新计算" : pendingEdits ? "装配有未保存修改" : "可计算末端位姿"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {newPart}
          <Button size="sm" variant="outline" onClick={() => submit(false)}><Save />{trial ? "更新试用装配" : "保存装配"}</Button>
          <Button size="sm" disabled={!checked.a || !!checked.issues.length} onClick={() => submit(true)}><Play />{trial ? "更新并计算位姿" : "保存并计算"}</Button>
        </div>
      </div>
      {!!checked.issues.length && <ul className="list-disc space-y-1 break-words pl-5 text-xs leading-5 text-amber-300">
        {checked.issues.map((issue, i) => <li key={i}>{issue}</li>)}
      </ul>}
      {run && <div ref={result} className="scroll-mt-32"><MechanicalPoseResults resolved={run.resolved} /></div>}
      <details className="surface space-y-3 p-4" aria-label="机械装配设置">
        <summary className="cursor-pointer text-sm font-medium">装配设置 · {d.name}</summary>
        {titleField}
        {!trial && <>
          <p className="text-xs text-amber-300">载入样板会替换当前装配并保存，建议先导出装配关系。</p>
          {presets}
        </>}
      </details>
      <section ref={inspector} tabIndex={-1} className="surface scroll-mt-32 space-y-3 p-4 focus:outline-none" aria-label="设备实例与安装关系">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5">
          <div>
            <h3 className="text-sm font-semibold sm:text-base">
              零件与安装点 <span className="mono ml-1 text-xs text-muted-foreground">({d.nodes.length} 个实例)</span>
            </h3>
            <p className="text-[11px] text-muted-foreground">在模型或结构树中选中零件，再指定设备包和父安装点。</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setShowAllNodes((v) => !v)}>
              {showAllNodes ? "返回结构树" : "展开全部实例表单"}
            </Button>
            <Button size="sm" variant="outline" className="h-8 text-xs" disabled={d.nodes.length >= MECHANICAL_LIMITS.nodes} onClick={add}>
              <Plus />添加实例
            </Button>
          </div>
        </div>

        {showAllNodes ? (
          <div className="space-y-2.5">{d.nodes.map(renderNodeEditor)}</div>
        ) : (
          <div className="grid gap-3 lg:grid-cols-[minmax(15rem,21rem)_minmax(0,1fr)]">
            <div
              className="surface-inset max-h-52 lg:max-h-96 space-y-1 overflow-y-auto p-2 thin-scrollbar"
              role="listbox"
              aria-label="装配层级结构树"
              onKeyDown={handleTreeKeyDown}
            >
              {treeRows.map(({ node, depth }) => {
                const pkg = packages.get(node.packageKey);
                const hasMismatch = nodeMismatchSummary(node).items.length > 0;
                const jointType = node.coupledTo
                  ? "随动"
                  : pkg?.mechanics?.kind === "part"
                    ? pkg.mechanics.joint.type === "slide"
                      ? "移动"
                      : pkg.mechanics.joint.type === "hinge"
                        ? "转动"
                        : "固定"
                    : "结构";
                const isSelected = activeNode?.key === node.key;
                return (
                  <button
                    key={node.key}
                    ref={(el) => { if (el) treeOptionRefs.current.set(node.key, el); else treeOptionRefs.current.delete(node.key); }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => setSelectedNodeId(node.id)}
                    style={{ paddingLeft: `${8 + depth * 12}px` }}
                    className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors ${
                      isSelected ? "bg-primary/15 font-medium text-primary" : "text-foreground/85 hover:bg-muted/60"
                    }`}
                  >
                    <span className="min-w-0 truncate">{depth > 0 ? "↳ " : ""}{node.label || node.id}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {hasMismatch && <AlertTriangle aria-label="接口待核对" className="size-3 text-amber-400" />}
                      <span className="rounded bg-background/80 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {jointType}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="min-w-0">
              {activeNode ? renderNodeEditor(activeNode) : <p className="text-xs text-muted-foreground">暂无零件实例。</p>}
            </div>
          </div>
        )}
      </section>
      <section className="surface space-y-3 p-4 sm:p-5" aria-label="输出与关节指令"><h3 className="text-base font-semibold">输出与关节指令</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="min-w-0"><span className="field-label">输出实例</span><select aria-label="输出实例" className={selectClass} value={endNode?.key ?? d.output.node}
            onChange={e => { const node = nodeOf(d, e.target.value); if (node) edit({ ...d, output: { node: node.key, mount: chooseMount(packages.get(node.packageKey), d.output.mount) } }); }}>
            {!endNode && <option value={d.output.node}>{idOf(d, d.output.node) || "未指定"}（待选择）</option>}
            {d.nodes.map(n => <option value={n.key} key={n.key}>{n.id}</option>)}</select></label>
          <label className="min-w-0"><span className="field-label">输出安装点</span><select aria-label="输出安装点" className={selectClass} value={d.output.mount}
            onChange={e => edit({ ...d, output: { ...d.output, mount: e.target.value } })}><option value="">请选择对外输出</option>
            {d.output.mount && !endPorts.includes(d.output.mount) && <option value={d.output.mount}>{d.output.mount}（待核对）</option>}
            {endPorts.map(id => <option key={id}>{id}</option>)}</select></label>
        </div>
        {controls.length > 0 && <div className="grid gap-3 border-t pt-3 sm:grid-cols-2">{controls.map(c => {
          const unit = c.joint?.type === "slide" ? "mm" : c.joint?.type === "hinge" ? "°" : "";
          return <div className="min-w-0" key={c.key}><label><span className="field-label break-all">指令 {c.path}{unit && `（${unit}）`}</span>
            <Input type="number" step="any" aria-label={`指令 ${c.path}${unit ? "（" + unit + "）" : ""}`} value={d.commands[c.key] ?? String(c.inherited ?? "")}
              onChange={e => edit({ ...d, commands: { ...d.commands, [c.key]: e.target.value } })} /></label>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {c.joint && c.joint.type !== "fixed" ? <span>范围 {c.joint.range.join(" 至 ")} {unit}。{c.path.includes("/") ? "子装配的默认指令为" : "未指定时取"} {c.inherited} {unit}。</span> : <span>关节路径待核对。</span>}
              {Object.hasOwn(d.commands, c.key) && <button type="button" className="text-primary hover:underline" onClick={() => {
                const commands = { ...d.commands }; delete commands[c.key]; edit({ ...d, commands });
              }}>{c.joint ? "沿用默认指令" : "移除这条指令"}</button>}
            </div></div>;
        })}</div>}
      </section>
    </>}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <a target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary" href="https://github.com/lusipad/omg/blob/main/docs/机械安装点与子装配.md">机械安装点与子装配<ExternalLink className="size-3" /></a>
      <div className="flex flex-wrap gap-2">
        {onSendToMujoco && !trial && checked.a && !checked.issues.length && <Button size="sm" variant="secondary" onClick={() => void onSendToMujoco(checked.a!)}>
          <Box />编译至 MuJoCo 物理台
        </Button>}
        {!empty && <Button size="sm" variant="outline" disabled={!checked.a} onClick={() => { if (checked.a) downloadJson(checked.a, checked.a.name + ".assembly.json"); }}><Download />导出装配关系</Button>}
      </div>
    </div>
    {!empty && <MechanicalBundleControls key={d.id} workspace={workspace} assembly={checked.a} onInstallBundle={onInstallBundle} />}
    <Dialog open={creatorOpen} onOpenChange={setCreatorOpen}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>新建参数化三维基本件</DialogTitle>
          <DialogDescription>
            支持基础几何积木、工业铝型材/导轨/丝杠/电机/电主轴与外部 .STL/.OBJ/.GLB 网格，生成后自动加入当前装配。
          </DialogDescription>
        </DialogHeader>
        <Suspense fallback={<p role="status" className="py-4 text-xs text-muted-foreground">正在加载基本件编辑器…</p>}>
          <PrimitivePartCreator
            onCreate={handlePrimitiveCreated}
            onCancel={() => setCreatorOpen(false)}
            submitLabel="创建并加入当前装配"
          />
        </Suspense>
      </DialogContent>
    </Dialog>
  </section>;
}
