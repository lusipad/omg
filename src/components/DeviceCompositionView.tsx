import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Crosshair,
  ExternalLink,
  GitFork,
  Layers,
  ListTree,
  Pencil,
  Search,
  Table2,
  X,
} from "lucide-react";
import { compositionKind, getDeviceParts } from "@contracts/device-composition";
import { getFactoryModel, resolveFactoryParameters } from "@contracts/factory";
import { packageKey, type DevicePackage } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { compositionTrail, deviceIdentity, visibleCompositionRoots, type CompositionLine, type CompositionRoot } from "@/lib/device-composition-view";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import DeviceCompositionEditor from "./DeviceCompositionEditor";
import DeviceCompositionSummary from "./DeviceCompositionSummary";
import DevicePartDiagram, { PartIllustration, type DiagramMode } from "./DevicePartDiagram";
import "./DeviceCompositionView.css";

type Props = {
  workspace: TwinWorkspace; roots: readonly CompositionRoot[]; lines?: readonly CompositionLine[]; initialRootId?: string;
  onApplyRevision?: (rootId: string, workspace: TwinWorkspace, newRootKey: string) => void;
  onEditingChange?: (editing: boolean) => void;
  onOpenMotorAxis?: (resourceId: string, axisId: string) => void;
};

type TreeStatus = "assembly" | "leaf" | "unknown" | "missing";

const statusMeta: Record<TreeStatus, { label: string; pill: string; dot: string }> = {
  assembly: { label: "装配件", pill: "border-sky-500/35 bg-sky-500/10 text-sky-300", dot: "bg-sky-400" },
  leaf: { label: "最小件", pill: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300", dot: "bg-emerald-400" },
  unknown: { label: "待补明细", pill: "border-amber-500/40 bg-amber-500/10 text-amber-300", dot: "bg-amber-400" },
  missing: { label: "缺少修订", pill: "border-destructive/45 bg-destructive/15 text-destructive", dot: "bg-destructive" },
};

const cycleMeta = { label: "循环引用", pill: "border-destructive/45 bg-destructive/15 text-destructive", dot: "bg-destructive" };

const selectClass = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm";
const pathKey = (path: readonly string[]) => JSON.stringify(path);
const pathSet = (path: readonly string[]) => new Set(Array.from({ length: path.length + 1 }, (_, i) => pathKey(path.slice(0, i))));
function treeState(pkg?: DevicePackage): TreeStatus { return pkg ? compositionKind(pkg) : "missing"; }

interface TreeIndex {
  branchKeys: Set<string>;
  counts: Record<TreeStatus, number> & { total: number };
  issues: { path: string[]; key: string; label: string; id: string; status: "unknown" | "missing" }[];
  truncated: boolean;
}

function indexTree(
  rootId: string,
  rootLabel: string,
  rootPackageKey: string,
  installed: ReadonlyMap<string, DevicePackage>,
  maxNodes = 1500,
): TreeIndex {
  const branchKeys = new Set<string>();
  const counts: Record<TreeStatus, number> & { total: number } = { assembly: 0, leaf: 0, unknown: 0, missing: 0, total: 0 };
  const issues: TreeIndex["issues"] = [];
  let truncated = false;

  function visit(
    node: { id: string; label: string; packageKey: string },
    path: string[],
    parents: Set<string>,
  ) {
    if (counts.total >= maxNodes) { truncated = true; return; }
    counts.total += 1;
    const pkg = installed.get(node.packageKey);
    const cycle = parents.has(node.packageKey);
    const status = treeState(pkg);
    counts[status] += 1;
    const key = pathKey(path);
    if (!cycle && (status === "unknown" || status === "missing")) {
      issues.push({ path, key, label: node.label, id: node.id, status });
    }
    if (!pkg || cycle) return;
    const children = getDeviceParts(pkg);
    if (!children.length) return;
    branchKeys.add(key);
    const nextParents = new Set(parents);
    nextParents.add(node.packageKey);
    for (const child of children) {
      if (counts.total >= maxNodes) { truncated = true; break; }
      visit(child, [...path, child.id], nextParents);
    }
  }

  visit({ id: rootId, label: rootLabel, packageKey: rootPackageKey }, [], new Set());
  return { branchKeys, counts, issues, truncated };
}

function searchTree(
  rootId: string,
  rootLabel: string,
  rootPackageKey: string,
  installed: ReadonlyMap<string, DevicePackage>,
  rawQuery: string,
  maxNodes = 2000,
) {
  const q = rawQuery.trim().toLocaleLowerCase();
  if (!q) return null;
  const visible = new Set<string>();
  const matched = new Set<string>();
  let visited = 0;

  function visit(
    node: { id: string; label: string; packageKey: string },
    path: string[],
    parents: Set<string>,
  ): boolean {
    if (visited >= maxNodes) return false;
    visited += 1;
    const pkg = installed.get(node.packageKey);
    const cycle = parents.has(node.packageKey);
    const status = treeState(pkg);
    const identity = deviceIdentity(node.packageKey, pkg);
    const selfMatch = [node.label, node.id, ...identity, statusMeta[status].label]
      .some(value => value.toLocaleLowerCase().includes(q));

    let childMatch = false;
    if (pkg && !cycle) {
      const children = getDeviceParts(pkg);
      if (children.length) {
        const nextParents = new Set(parents);
        nextParents.add(node.packageKey);
        for (const child of children) {
          if (visit(child, [...path, child.id], nextParents)) childMatch = true;
        }
      }
    }
    const key = pathKey(path);
    if (selfMatch) matched.add(key);
    if (selfMatch || childMatch) {
      visible.add(key);
      return true;
    }
    return false;
  }

  visit({ id: rootId, label: rootLabel, packageKey: rootPackageKey }, [], new Set());
  return { visible, matched };
}

function TreeItem({
  installed,
  node,
  path,
  activePath,
  expanded,
  parents,
  filter,
  onSelect,
  onToggle,
}: {
  installed: ReadonlyMap<string, DevicePackage>;
  node: { id: string; label: string; packageKey: string; quantity: number };
  path: string[];
  activePath: string[];
  expanded: ReadonlySet<string>;
  parents: string[];
  filter: { visible: ReadonlySet<string>; matched: ReadonlySet<string> } | null;
  onSelect: (path: string[]) => void;
  onToggle: (path: string[]) => void;
}) {
  const key = pathKey(path);
  const pkg = installed.get(node.packageKey);
  const cycle = parents.includes(node.packageKey);
  const status = treeState(pkg);
  const allChildren = pkg && !cycle ? getDeviceParts(pkg) : [];
  const children = filter
    ? allChildren.filter(child => filter.visible.has(pathKey([...path, child.id])))
    : allChildren;
  const branch = allChildren.length > 0;
  const open = filter ? children.length > 0 : expanded.has(key);
  const ancestor = path.length <= activePath.length && path.every((id, i) => activePath[i] === id);
  const current = ancestor && path.length === activePath.length;
  const childId = ancestor ? activePath[path.length] : undefined;
  const [manual, setManual] = useState<{ childId?: string; page: number } | null>(null);
  const perPage = 20;
  const autoPage = childId ? Math.floor(Math.max(0, children.findIndex(c => c.id === childId)) / perPage) : 0;
  const page = Math.min(Math.max(0, Math.ceil(children.length / perPage) - 1), manual && manual.childId === childId ? manual.page : autoPage);

  if (filter && !filter.visible.has(key)) return null;
  const isDirectMatch = filter?.matched.has(key) ?? false;
  const badge = cycle ? cycleMeta : statusMeta[status];

  return <li>
    <div
      className={`group flex min-w-0 items-center rounded-md border border-transparent px-0.5 py-0.5 transition-colors ${
        current
          ? "border-primary/30 bg-primary/12 text-primary"
          : isDirectMatch
            ? "bg-accent/55"
            : "hover:bg-accent/40"
      }`}
      style={{ paddingLeft: Math.min(path.length, 5) * 10 + 2 }}
    >
      {branch ? (
        <button
          type="button"
          aria-label={`${open ? "收起" : "展开"}槽位 ${node.label}（${node.id}）`}
          aria-expanded={open}
          onClick={() => onToggle(path)}
          className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
      ) : (
        <span className="grid size-6 shrink-0 place-items-center text-muted-foreground/75">
          <Box size={11} aria-hidden="true" />
        </span>
      )}
      <button
        type="button"
        data-tree-node-btn="true"
        data-tree-path={key}
        data-tree-branch={branch ? (open ? "open" : "closed") : "leaf"}
        aria-current={current ? "true" : undefined}
        aria-label={`树中选择 ${node.label}（${node.id}）`}
        onClick={() => onSelect(path)}
        className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm py-1 pr-1.5 text-left text-xs hover:text-primary"
      >
        <span
          aria-hidden="true"
          title={badge.label}
          className={`size-1.5 shrink-0 rounded-full ${badge.dot}`}
        />
        <span className={`min-w-0 truncate ${isDirectMatch ? "font-medium text-foreground" : ""}`} title={`${node.label} (${node.id}) · ${badge.label}`}>
          {node.label}
        </span>
        {(status === "unknown" || status === "missing" || cycle) && (
          <span className={`shrink-0 rounded border px-1 py-0 text-[10px] leading-4 ${badge.pill}`}>
            {cycle ? "循环" : status === "missing" ? "缺修订" : "待补"}
          </span>
        )}
        <span className="ml-auto shrink-0 whitespace-nowrap font-mono text-[10px] text-muted-foreground">×{node.quantity}</span>
      </button>
    </div>
    {branch && open && (
      <>
        <ul>
          {children.slice(page * perPage, (page + 1) * perPage).map(child => (
            <TreeItem
              key={child.id}
              installed={installed}
              node={child}
              path={[...path, child.id]}
              activePath={activePath}
              expanded={expanded}
              parents={[...parents, node.packageKey]}
              filter={filter}
              onSelect={onSelect}
              onToggle={onToggle}
            />
          ))}
        </ul>
        {children.length > perPage && (
          <div role="group" aria-label={`${node.label}的树目录分页`} className="flex flex-wrap items-center gap-2 py-1 pl-6 text-[11px] text-muted-foreground">
            <button type="button" disabled={!page} className="px-1 text-primary disabled:opacity-40" onClick={() => setManual({ childId, page: page - 1 })}>上一组</button>
            <span>{page * perPage + 1}–{Math.min(children.length, (page + 1) * perPage)} / {children.length}</span>
            <button type="button" disabled={(page + 1) * perPage >= children.length} className="px-1 text-primary disabled:opacity-40" onClick={() => setManual({ childId, page: page + 1 })}>下一组</button>
          </div>
        )}
      </>
    )}
  </li>;
}

function ParameterSources({ root, installed, path, onLocate }: {
  root: CompositionRoot; installed: ReadonlyMap<string, DevicePackage>; path: string[]; onLocate: (path: string[]) => void;
}) {
  const device = installed.get(root.packageKey), factory = device?.factory, model = getFactoryModel(factory?.modelRef);
  if (!device || !factory || !model) return null;
  const bindings = factory.partParameters ?? {};
  const specs = model.parameters.filter(spec => !path.length || path.every((id, i) => bindings[spec.key]?.path[i] === id));
  if (!specs.length) return null;
  const { parameterSources, issues } = resolveFactoryParameters(device, model, installed, root.parameters);
  return <details className="rounded-md border bg-background/40 p-2.5 text-xs">
    <summary className="cursor-pointer font-medium">{path.length ? "本分支关联的工厂参数" : "工厂求解参数与来源"}</summary>
    <p className="mt-2 break-all text-muted-foreground">{model.id} @ {factory.modelRef.version}</p>
    <dl className="mt-2 divide-y">{specs.map(spec => {
      const origin = parameterSources[spec.key], binding = bindings[spec.key];
      return <div key={spec.key} className="flex flex-wrap items-baseline justify-between gap-1 py-1.5">
        <dt className="font-medium">{spec.label}</dt>
        <dd className="min-w-0 break-all">
          {origin ? <><span className="mono">{origin.value} {origin.unit}</span><span className="ml-2 text-muted-foreground">
            {origin.kind === "instance" ? "实例覆盖" : origin.kind === "device" ? "设备包" : "部件额定值"}
          </span></> : <span className="text-amber-300">待补参数</span>}
        </dd>
        {binding && <dd className="w-full break-all">
          <button type="button" className="text-left text-primary underline underline-offset-2" onClick={() => onLocate(binding.path)}>
            {binding.path.join(" / ")} · {binding.rating}
          </button>
        </dd>}
      </div>;
    })}</dl>
    {issues.length > 0 && <ul className="mt-2 space-y-1 break-all text-amber-300">{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
  </details>;
}

function CompositionSession({ workspace, roots, lines, initialRootId, onApplyRevision, onEditingChange, onOpenMotorAxis }: Props) {
  const [lineId, setLineId] = useState("");
  const [selectedId, setSelectedId] = useState(initialRootId ?? roots[0]?.id ?? "");
  const [requestedPath, setPath] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(() => pathSet([]));
  const [mobileTree, setMobileTree] = useState(false);
  const [mode, setMode] = useState<"parts" | "totals">("parts");
  const [diagram, setDiagram] = useState<DiagramMode>("slots");
  const [treeQuery, setTreeQuery] = useState("");
  const [issueCursor, setIssueCursor] = useState(0);
  const [edit, setEdit] = useState<{ id: string; rootKey: string; path: string[] } | null>(null);
  const treeId = useId(), treeList = useRef<HTMLUListElement>(null), notify = useRef(onEditingChange);
  const installed = useMemo(() => new Map(workspace.packages.map(pkg => [packageKey(pkg), pkg])), [workspace.packages]);
  const { labels, partsByKey } = useMemo(() => {
    const labels = new Map<string, string>(), partsByKey = new Map<string, ReturnType<typeof getDeviceParts>>();
    for (const p of workspace.packages) {
      const children = getDeviceParts(p); partsByKey.set(packageKey(p), children);
      for (const slot of children) if (!labels.has(slot.packageKey)) labels.set(slot.packageKey, slot.label);
    }
    return { labels, partsByKey };
  }, [workspace.packages]);
  const line = lines?.find(l => l.id === lineId);
  const filtered = useMemo(() => visibleCompositionRoots(roots, line?.resourceIds), [roots, line]);
  const root = filtered.find(r => r.id === selectedId) ?? filtered[0];
  const trail = root ? compositionTrail(installed, root, root.id === selectedId ? requestedPath : []) : [];
  const node = trail.at(-1), path = trail.slice(1).map(n => n.id);
  const currentPath = pathKey(path);
  const cycle = !!node && trail.slice(0, -1).some(ancestor => ancestor.packageKey === node.packageKey);
  const selected = node?.device;
  const parts = node && !cycle ? partsByKey.get(node.packageKey) ?? [] : [];
  const editing = !!edit && !!onApplyRevision && edit.id === root?.id && edit.rootKey === root?.packageKey;

  const treeIndex = useMemo(() => {
    const target = filtered.find(r => r.id === selectedId) ?? filtered[0];
    return target ? indexTree(target.id, target.label, target.packageKey, installed) : null;
  }, [filtered, selectedId, installed]);
  const treeFilter = useMemo(() => {
    if (!treeQuery.trim()) return null;
    const target = filtered.find(r => r.id === selectedId) ?? filtered[0];
    return target ? searchTree(target.id, target.label, target.packageKey, installed, treeQuery) : null;
  }, [filtered, selectedId, installed, treeQuery]);

  useLayoutEffect(() => { notify.current = onEditingChange; }, [onEditingChange]);
  useLayoutEffect(() => {
    notify.current?.(editing);
    return () => { if (editing) notify.current?.(false); };
  }, [editing]);
  useLayoutEffect(() => {
    const list = treeList.current, row = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !row || !list.clientHeight) return;
    const box = list.getBoundingClientRect(), item = row.getBoundingClientRect();
    if (item.bottom > box.bottom) list.scrollTop += item.bottom - box.bottom;
    else if (item.top < box.top) list.scrollTop -= box.top - item.top;
  }, [currentPath, root?.id, mobileTree, mode]);
  if (edit && !editing) setEdit(null);

  function navigate(id: string, next: string[], closeMobile = true) {
    setSelectedId(id);
    setPath(next);
    setExpanded(old => new Set([...(id === selectedId ? old : []), ...pathSet(next)]));
    setMode("parts");
    if (closeMobile) setMobileTree(false);
  }
  function toggle(branch: string[]) {
    const key = pathKey(branch);
    setExpanded(old => { const next = new Set(old); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  }

  function expandAll() {
    if (!treeIndex) return;
    setExpanded(new Set([pathKey([]), ...treeIndex.branchKeys]));
  }

  function collapseAll() {
    setExpanded(pathSet([]));
  }

  function jumpToNextIssue() {
    if (!root || !treeIndex?.issues.length) return;
    const currentIdx = treeIndex.issues.findIndex(item => item.key === currentPath);
    const nextIdx = currentIdx >= 0
      ? (currentIdx + 1) % treeIndex.issues.length
      : issueCursor % treeIndex.issues.length;
    const target = treeIndex.issues[nextIdx];
    setIssueCursor((nextIdx + 1) % treeIndex.issues.length);
    setTreeQuery("");
    navigate(root.id, target.path);
  }

  function handleTreeKeyDown(event: KeyboardEvent<HTMLUListElement>) {
    if (!root) return;
    const list = treeList.current;
    if (!list) return;
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('[data-tree-node-btn="true"]'));
    if (!buttons.length) return;
    const active = document.activeElement instanceof HTMLButtonElement && list.contains(document.activeElement)
      ? document.activeElement
      : list.querySelector<HTMLButtonElement>('[aria-current="true"]');
    const idx = active ? buttons.indexOf(active) : -1;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const target = buttons[idx < 0 ? 0 : Math.min(buttons.length - 1, idx + 1)];
      if (target) {
        const parsed = JSON.parse(target.dataset.treePath ?? "[]") as string[];
        navigate(root.id, parsed, false);
        target.focus();
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const target = buttons[idx <= 0 ? 0 : idx - 1];
      if (target) {
        const parsed = JSON.parse(target.dataset.treePath ?? "[]") as string[];
        navigate(root.id, parsed, false);
        target.focus();
      }
    } else if (event.key === "Home") {
      event.preventDefault();
      const target = buttons[0];
      const parsed = JSON.parse(target.dataset.treePath ?? "[]") as string[];
      navigate(root.id, parsed, false);
      target.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      const target = buttons[buttons.length - 1];
      const parsed = JSON.parse(target.dataset.treePath ?? "[]") as string[];
      navigate(root.id, parsed, false);
      target.focus();
    } else if (event.key === "ArrowRight" && active) {
      const branchState = active.dataset.treeBranch;
      const parsed = JSON.parse(active.dataset.treePath ?? "[]") as string[];
      if (branchState === "closed") {
        event.preventDefault();
        toggle(parsed);
      } else if (branchState === "open" && idx >= 0 && idx + 1 < buttons.length) {
        event.preventDefault();
        const nextBtn = buttons[idx + 1];
        const nextParsed = JSON.parse(nextBtn.dataset.treePath ?? "[]") as string[];
        navigate(root.id, nextParsed, false);
        nextBtn.focus();
      }
    } else if (event.key === "ArrowLeft" && active) {
      const branchState = active.dataset.treeBranch;
      const parsed = JSON.parse(active.dataset.treePath ?? "[]") as string[];
      if (branchState === "open" && !treeFilter) {
        event.preventDefault();
        toggle(parsed);
      } else if (parsed.length > 0) {
        event.preventDefault();
        const parentPath = parsed.slice(0, -1);
        navigate(root.id, parentPath, false);
        const parentKey = pathKey(parentPath);
        const parentBtn = buttons.find(btn => btn.dataset.treePath === parentKey);
        parentBtn?.focus();
      }
    }
  }

  if (editing && edit && onApplyRevision) return <DeviceCompositionEditor workspace={workspace} rootKey={edit.rootKey} path={edit.path}
    onCancel={() => setEdit(null)} onApply={(next, newRootKey) => {
      onApplyRevision(edit.id, next, newRootKey);
      if (edit.id === edit.rootKey) setSelectedId(newRootKey);
      setEdit(null);
    }} />;

  const status = treeState(node?.device);
  const badge = cycle ? cycleMeta : statusMeta[status];
  const [maker, model, revision] = node ? deviceIdentity(node.packageKey, node.device) : ["", "", ""];
  const ratings = Object.entries(selected?.composition?.ratings ?? {});
  const modelRef = selected?.factory?.modelRef ?? selected?.motorPhysics?.modelRef ?? selected?.servo?.modelRef ?? selected?.feed?.modelRef;
  const axisPorts = root && onOpenMotorAxis ? installed.get(root.packageKey)?.axisPorts?.filter(port =>
    !path.length || (port.path.length <= path.length && port.path.every((id, i) => path[i] === id))) : undefined;
  const groupName = line ? line.name : lines ? "整厂" : roots.length === 1 ? roots[0].label : "设备库";
  const allExpanded = !!treeIndex && treeIndex.branchKeys.size > 0
    && [...treeIndex.branchKeys].every(k => expanded.has(k));

  return <section className="composition-view min-w-0 space-y-3" aria-label="设备组成与明细">
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      {!!lines?.length && <label className="min-w-[min(100%,10rem)] flex-1"><span className="field-label">结构范围</span>
        <select className={selectClass} value={line?.id ?? ""} onChange={e => {
          const id = e.target.value; setLineId(id);
          const choices = visibleCompositionRoots(roots, lines.find(l => l.id === id)?.resourceIds);
          if (!choices.some(r => r.id === selectedId)) { setSelectedId(choices[0]?.id ?? ""); setPath([]); setExpanded(pathSet([])); setTreeQuery(""); }
        }}><option value="">整厂 · {roots.length} 台实际设备</option>
          {lines.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select></label>}
      {(roots.length > 1 || !!lines?.length) && <label className="min-w-[min(100%,11rem)] flex-1"><span className="field-label">设备实例</span>
        <select className={selectClass} disabled={!root} value={root?.id ?? ""} onChange={e => { setTreeQuery(""); navigate(e.target.value, []); }}>
          {!root && <option value="">当前范围没有设备</option>}
          {filtered.map(r => <option key={r.id} value={r.id}>{r.label} · {r.id}</option>)}
        </select></label>}
      {!!root && <div role="group" aria-label="组成视图" className="flex flex-wrap gap-1 rounded-lg border bg-card/70 p-0.5">
        <Button size="sm" variant={mode === "parts" ? "secondary" : "ghost"} type="button" aria-pressed={mode === "parts"} onClick={() => setMode("parts")}><GitFork />逐层拆解</Button>
        <Button size="sm" variant={mode === "totals" ? "secondary" : "ghost"} type="button" aria-pressed={mode === "totals"} onClick={() => setMode("totals")}><Table2 />基本件汇总</Button>
      </div>}
    </div>
    {!root || !node ? <p role="status" className="surface-inset p-3 text-sm text-muted-foreground">{line ? "这条产线尚未引用设备。" : "当前范围尚无设备实例。"}</p>
      : mode === "totals" ? <DeviceCompositionSummary packages={workspace.packages} installed={installed} labels={labels} roots={filtered}
        root={root} node={node} path={path} groupName={groupName} onLocate={(id, next) => navigate(id, next)} />
        : <>
          <nav aria-label="部件路径" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-lg border bg-background/50 px-2.5 py-2">
            <button
              className="composition-tree-toggle inline-flex shrink-0 items-center gap-1.5 rounded-md border border-primary/30 bg-primary/10 px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/15"
              type="button"
              onClick={() => setMobileTree(!mobileTree)}
              aria-controls={treeId}
              aria-expanded={mobileTree}
            >
              <ListTree size={14} />
              <span>{mobileTree ? "收起装配树" : "装配树"}</span>
            </button>
            <span className="hidden items-center gap-1 rounded bg-secondary/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground sm:inline-flex" title="当前所在层级深度">
              <Layers size={11} aria-hidden="true" />L{trail.length}
            </span>
            <ol className="composition-crumbs flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-1 text-xs">
              {trail.map((item, i) => trail.length > 8 && i === 1 ? <li key="ancestors" className="min-w-0">
                <select aria-label="跳转到中间层级" value="" className="max-w-[11rem] rounded border bg-background py-0.5 text-xs" onChange={e => {
                  if (e.target.value) navigate(root.id, path.slice(0, Number(e.target.value)));
                }}>
                  <option value="">中间 {trail.length - 4} 层</option>
                  {trail.slice(1, -3).map((ancestor, index) => <option key={index} value={index + 1}>第 {index + 2} 层 · {ancestor.label}</option>)}
                </select>
              </li> : trail.length > 8 && i > 1 && i < trail.length - 3 ? null : <li className="flex min-w-0 max-w-full items-center gap-1" key={i}>
                {i > 0 && <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-muted-foreground" />}
                {i === trail.length - 1
                  ? <span aria-current="page" className="break-all rounded bg-primary/12 px-1.5 py-0.5 font-medium text-primary">{item.label}</span>
                  : <button className="break-all rounded px-1 py-0.5 text-left text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground" type="button"
                    onClick={() => navigate(root.id, path.slice(0, i))}>{item.label}</button>}
              </li>)}
            </ol>
            <div className="flex shrink-0 items-center gap-1.5">
              {treeIndex && treeIndex.issues.length > 0 && (
                <Button
                  size="sm"
                  variant="outline"
                  type="button"
                  onClick={jumpToNextIssue}
                  className="h-7 border-amber-500/35 bg-amber-500/10 px-2 text-[11px] text-amber-300 hover:bg-amber-500/20 hover:text-amber-200"
                >
                  <Crosshair className="size-3.5" />
                  定位待补/缺修订 ({treeIndex.issues.length})
                </Button>
              )}
              {!!path.length && (
                <Button size="sm" variant="ghost" type="button" className="h-7 px-2 text-xs" onClick={() => navigate(root.id, path.slice(0, -1))}>
                  <ArrowLeft className="size-3.5" />上一级
                </Button>
              )}
            </div>
          </nav>

          <div className="composition-browser">
            <div id={treeId} data-open={mobileTree} className="composition-index-shell min-w-0">
              <aside aria-label="装配树" className="composition-index composition-index-inner rounded-lg border bg-background/45">
                <div className="space-y-2 border-b p-2">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <h3 className="px-0.5 text-xs font-medium text-foreground">安装槽位</h3>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={allExpanded ? collapseAll : expandAll}
                        disabled={!treeIndex?.branchKeys.size || !!treeFilter}
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-40"
                        title={allExpanded ? "收起全部装配节点" : "展开全部装配节点"}
                      >
                        {allExpanded ? <ChevronsDownUp size={12} /> : <ChevronsUpDown size={12} />}
                        <span>{allExpanded ? "全部收起" : "全部展开"}</span>
                      </button>
                    </div>
                  </div>
                  <div className="relative">
                    <Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      aria-label="搜索装配树节点"
                      type="search"
                      value={treeQuery}
                      onChange={e => setTreeQuery(e.target.value)}
                      placeholder="搜索槽位、型号、状态…"
                      className="h-8 bg-background/70 pl-7 pr-7 text-xs"
                    />
                    {treeQuery && (
                      <button
                        type="button"
                        aria-label="清空节点搜索"
                        onClick={() => setTreeQuery("")}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                  {treeIndex && (
                    <div className="flex flex-wrap items-center gap-1 text-[10px]" aria-label="结构状态统计">
                      <span className={`rounded border px-1.5 py-0.5 ${statusMeta.assembly.pill}`}>装配件 {treeIndex.counts.assembly}</span>
                      <span className={`rounded border px-1.5 py-0.5 ${statusMeta.leaf.pill}`}>最小件 {treeIndex.counts.leaf}</span>
                      {treeIndex.counts.unknown > 0 && (
                        <span className={`rounded border px-1.5 py-0.5 ${statusMeta.unknown.pill}`}>待补 {treeIndex.counts.unknown}</span>
                      )}
                      {treeIndex.counts.missing > 0 && (
                        <span className={`rounded border px-1.5 py-0.5 ${statusMeta.missing.pill}`}>缺修订 {treeIndex.counts.missing}</span>
                      )}
                    </div>
                  )}
                  {treeFilter && (
                    <p role="status" className="text-[11px] text-muted-foreground">
                      匹配到 <span className="mono text-foreground">{treeFilter.matched.size}</span> 个节点
                    </p>
                  )}
                </div>
                <div className="p-1.5">
                  {treeFilter && treeFilter.matched.size === 0 ? (
                    <p role="status" className="p-3 text-center text-xs text-muted-foreground">没有匹配“{treeQuery.trim()}”的安装槽位。</p>
                  ) : (
                    <ul
                      ref={treeList}
                      aria-label="安装槽位目录"
                      onKeyDown={handleTreeKeyDown}
                      className="thin-scrollbar max-h-[30rem] space-y-0.5 overflow-y-auto pr-0.5"
                    >
                      <TreeItem
                        installed={installed}
                        node={root}
                        path={[]}
                        activePath={path}
                        expanded={expanded}
                        parents={[]}
                        filter={treeFilter}
                        onSelect={next => navigate(root.id, next)}
                        onToggle={toggle}
                      />
                    </ul>
                  )}
                </div>
                <p className="border-t px-2.5 py-1.5 text-[10px] text-muted-foreground">
                  支持 ↑ / ↓ 切换节点，← / → 折叠或展开
                </p>
              </aside>
            </div>

            <section aria-label="选中部件" className="min-w-0 space-y-3">
              <div className="surface-inset flex flex-wrap items-start justify-between gap-2 p-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-all text-base font-semibold">{node.label}</h3>
                    <span
                      aria-label="明细状态"
                      className={`status-pill ${badge.pill}`}
                    >
                      <span aria-hidden="true" className={`size-1.5 rounded-full ${badge.dot}`} />
                      {badge.label}
                    </span>
                  </div>
                  <p className="mt-1 break-all text-xs text-muted-foreground">
                    {[maker, model, revision && "修订 " + revision].filter(Boolean).join(" · ")}
                  </p>
                </div>
                {onApplyRevision && selected && !cycle && (
                  <Button size="sm" variant="outline" type="button" onClick={() => setEdit({ id: root.id, rootKey: root.packageKey, path })}>
                    <Pencil />编辑本层组成
                  </Button>
                )}
              </div>

              {(status === "unknown" || status === "missing") && !cycle && (
                <div role="status" className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
                  status === "missing" ? "border-destructive/35 bg-destructive/10 text-destructive" : "border-amber-500/35 bg-amber-500/10 text-amber-200"
                }`}>
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle size={14} className="shrink-0" />
                    {status === "missing"
                      ? "当前工程缺少此修订设备包，安装对应包后即可继续逐层拆解。"
                      : "此修订尚未声明内部子件明细或最小件边界。"}
                  </span>
                  {status === "unknown" && onApplyRevision && selected && (
                    <Button size="sm" variant="outline" type="button" className="h-7 text-xs" onClick={() => setEdit({ id: root.id, rootKey: root.packageKey, path })}>
                      立即补齐组成
                    </Button>
                  )}
                </div>
              )}

              <dl className="flex flex-wrap gap-x-5 gap-y-2 border-l-2 border-primary/60 pl-3 text-xs">
                <div><dt className="text-muted-foreground">{path.length ? "安装槽位" : "根实例"}</dt><dd className="mono break-all">{node.id}</dd></div>
                {path.length > 0 && <div><dt className="text-muted-foreground">每套数量</dt><dd className="mono" aria-label="每套数量">{node.quantity}</dd></div>}
                <div><dt className="text-muted-foreground">此路径累计数量</dt><dd className="mono break-all" aria-label="此路径累计数量">{String(node.cumulative)}</dd></div>
              </dl>
              {parts.length > 0 ? <DevicePartDiagram key={node.packageKey} parts={parts} installed={installed} mode={diagram} onModeChange={setDiagram}
                parentQuantity={node.cumulative} onChoose={id => navigate(root.id, [...path, id])} />
                : <div className="surface-inset flex min-w-0 items-center gap-2.5 p-2.5">
                  <div className="w-[4.5rem] shrink-0 rounded bg-[#192823]"><PartIllustration shape={selected?.composition?.shape} missing={!selected} /></div>
                  <p className="min-w-0 break-words text-sm">{cycle ? "这条路径重新指向了上级修订，请核对设备库的组成关系。"
                    : status === "leaf" ? "该修订将此部件明确列为最小建模单元。"
                    : status === "missing" ? "当前工程缺少此修订。安装对应设备包后，可继续查看其组成。"
                    : "此修订尚未声明内部组成。可补充子件清单，或按资料标记最小建模单元。"}</p>
                </div>}
              {selected?.composition?.note && <p className="break-words text-xs text-muted-foreground">{selected.composition.note}</p>}
              {ratings.length > 0 && <dl aria-label="部件额定值" className="grid gap-2 text-xs" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 9rem), 1fr))" }}>
                {ratings.map(([key, r]) => <div key={key} className="surface-inset p-2"><dt className="break-all text-muted-foreground">{r.label}</dt>
                  <dd className="mono mt-0.5 break-all text-foreground">{r.value} {r.unit}</dd></div>)}
              </dl>}
              {modelRef && <p className="break-all text-xs text-muted-foreground">模型 · <span className="mono text-foreground">{modelRef.id} @ {modelRef.version}</span></p>}
              {onOpenMotorAxis && !!axisPorts?.length && <div className="flex flex-wrap gap-2">{axisPorts.map(port =>
                <Button type="button" size="sm" variant="outline" key={port.id} onClick={() => onOpenMotorAxis(root.id, port.id)}>
                  组装电机并试跑 {port.name}
                </Button>)}</div>}
              <ParameterSources root={root} installed={installed} path={path} onLocate={next => navigate(root.id, next)} />
              {selected && <details className="rounded-md border bg-background/40 p-2.5 text-xs">
                <summary className="cursor-pointer font-medium">部件资料来源</summary>
                <div className="mt-2 space-y-1 break-words"><p>{selected.source.title}</p><p className="text-muted-foreground">{selected.source.locator}</p>
                  <p className="max-h-32 overflow-y-auto whitespace-pre-line text-muted-foreground">{selected.source.excerpt}</p>
                  {selected.source.url && <a className="inline-flex items-center gap-1 text-primary underline" href={selected.source.url} target="_blank" rel="noreferrer">
                    打开原始资料<ExternalLink size={12} /></a>}</div>
              </details>}
            </section>
          </div>
        </>}
  </section>;
}

export default function DeviceCompositionView(props: Props) {
  return <CompositionSession key={props.initialRootId ?? ""} {...props} />;
}
