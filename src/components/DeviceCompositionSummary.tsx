import { Fragment, useMemo, useState } from "react";
import { Check, ChevronDown, Copy, Download, Search, X } from "lucide-react";
import { compositionRollupCsv, rollupDeviceParts, type DeviceRollup } from "@contracts/device-composition";
import type { DevicePackage } from "@contracts/twin-device";
import { downloadBlob, downloadJson } from "@/lib/download";
import { exportDeviceLibrary } from "@/lib/device-library";
import { deviceIdentity, firstPartPath, type CompositionRoot, type PartOccurrence } from "@/lib/device-composition-view";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const states = { leaf: "最小件", unknown: "待补明细", missing: "缺少修订" } as const;
const statusPills = {
  leaf: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  unknown: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  missing: "border-destructive/45 bg-destructive/15 text-destructive",
} as const;
type Scope = "group" | "device" | "part";
type StatusFilter = "all" | "leaf" | "unknown" | "missing";

type Props = {
  packages: readonly DevicePackage[]; installed: ReadonlyMap<string, DevicePackage>;
  labels: ReadonlyMap<string, string>; roots: readonly CompositionRoot[]; root: CompositionRoot;
  node: PartOccurrence; path: string[]; groupName: string;
  onLocate: (rootId: string, path: string[]) => void;
};

function scaled(report: DeviceRollup, factor: bigint): DeviceRollup {
  if (factor === 1n) return report;
  return { ...report, leafQuantity: String(BigInt(report.leafQuantity) * factor),
    rows: report.rows.map(row => ({ ...row, quantity: String(BigInt(row.quantity) * factor) })) };
}

export default function DeviceCompositionSummary({ packages, installed, labels, roots, root, node, path, groupName, onLocate }: Props) {
  const [chosen, setChosen] = useState<Scope>("group");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [selectedKey, setSelectedKey] = useState("");
  const [copiedKind, setCopiedKind] = useState<"csv" | "text" | null>(null);
  const [error, setError] = useState("");
  const scope = chosen === "part" && !path.length ? "device" : chosen;
  const group = scope === "group", partial = scope === "part";
  const scopeName = group ? groupName : partial ? node.label : root.label;
  const outcome = useMemo(() => {
    try {
      const report = partial
        ? scaled(rollupDeviceParts(packages, [{ packageKey: node.packageKey, quantity: 1 }]), node.cumulative)
        : rollupDeviceParts(packages, group ? roots : [root]);
      return { report };
    } catch (cause) { return { issue: cause instanceof Error ? cause.message : "无法汇总部件结构。" }; }
  }, [group, partial, packages, roots, root, node.cumulative, node.packageKey]);
  const report = outcome.report;
  const contributions = useMemo(() => {
    if (!selectedKey || !report) return [];
    return (group ? roots : [root]).flatMap(item => {
      const key = partial ? node.packageKey : item.packageKey;
      const suffix = firstPartPath(installed, key, selectedKey);
      if (!suffix) return [];
      const unit = rollupDeviceParts(packages, [{ packageKey: key, quantity: 1 }]).rows.find(row => row.packageKey === selectedKey);
      return unit ? [{ item, quantity: String(BigInt(unit.quantity) * (partial ? node.cumulative : BigInt(item.quantity))),
        path: partial ? [...path, ...suffix] : suffix }] : [];
    });
  }, [selectedKey, report, group, roots, root, partial, node.packageKey, node.cumulative, installed, packages, path]);

  const counts = useMemo(() => {
    const all = report?.rows.length ?? 0;
    let leaf = 0, unknown = 0, missing = 0;
    for (const row of report?.rows ?? []) {
      if (row.status === "leaf") leaf += 1;
      else if (row.status === "unknown") unknown += 1;
      else missing += 1;
    }
    return { all, leaf, unknown, missing };
  }, [report]);

  const words = query.trim().toLocaleLowerCase();
  const rows = useMemo(() => (report?.rows ?? []).filter(row => {
    if (statusFilter !== "all" && row.status !== statusFilter) return false;
    if (!words) return true;
    return [labels.get(row.packageKey), ...deviceIdentity(row.packageKey, installed.get(row.packageKey)), states[row.status]]
      .some(value => value?.toLocaleLowerCase().includes(words));
  }), [report, statusFilter, words, labels, installed]);

  const rootKeys = group ? roots.map(r => r.packageKey) : [partial ? node.packageKey : root.packageKey];
  const select = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm";

  async function copyContent(kind: "csv" | "text") {
    if (!report) return;
    try {
      const filteredReport: DeviceRollup = { ...report, rows };
      const payload = kind === "csv"
        ? compositionRollupCsv(filteredReport)
        : [
            `【${scopeName}】基本件用量摘要`,
            `已确认最小件总量：${report.leafQuantity} 件（共 ${counts.leaf} 种最小件，${counts.unknown} 种待补明细，${counts.missing} 种缺少修订）`,
            `当前列表（${rows.length} 项${statusFilter !== "all" ? ` · 筛选：${states[statusFilter]}` : ""}${words ? ` · 关键词：${query.trim()}` : ""}）：`,
            ...rows.map((row, idx) => {
              const [maker, model, revision] = deviceIdentity(row.packageKey, installed.get(row.packageKey));
              const label = labels.get(row.packageKey) || model;
              const meta = [maker, model, revision && "@" + revision].filter(Boolean).join(" · ");
              const weight = row.netMassKg === undefined ? "" : ` · 单件净重 ${(row.netMassKg * 1000).toFixed(3)} g`;
              return `${idx + 1}. ${label} (${meta}) — ${row.quantity} 件 [${states[row.status]}]${weight}`;
            }),
          ].join("\n");
      if (!navigator.clipboard) throw new Error("当前浏览器环境不支持剪贴板写入。");
      await navigator.clipboard.writeText(payload);
      setCopiedKind(kind);
      setError("");
      window.setTimeout(() => setCopiedKind(prev => (prev === kind ? null : prev)), 2000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "复制失败，请改用导出按钮。");
    }
  }

  return <section aria-label="基本件用量汇总" className="min-w-0 space-y-3">
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      <label className="min-w-[min(100%,12rem)] flex-1"><span className="field-label">汇总范围</span>
        <select className={select} value={scope} onChange={e => { setChosen(e.target.value as Scope); setSelectedKey(""); setError(""); }}>
          <option value="group">{groupName}</option>
          {roots.length > 1 && <option value="device">当前设备 · {root.label}</option>}
          {roots.length === 1 && scope === "device" && <option value="device">当前设备 · {root.label}</option>}
          {path.length > 0 && <option value="part">当前节点 · {node.label}</option>}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="sm" variant="outline" disabled={!rows.length} onClick={() => void copyContent("text")}>
          {copiedKind === "text" ? <Check className="text-emerald-400" /> : <Copy />}
          {copiedKind === "text" ? "已复制摘要" : "复制文本摘要"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={!rows.length} onClick={() => void copyContent("csv")}>
          {copiedKind === "csv" ? <Check className="text-emerald-400" /> : <Copy />}
          {copiedKind === "csv" ? "已复制 CSV" : "复制 CSV"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={!report?.rows.length} onClick={() => {
          if (report) downloadBlob("\uFEFF" + compositionRollupCsv(report), scopeName + "-基本件用量.csv", "text/csv;charset=utf-8");
        }}><Download />导出用量 CSV</Button>
        <Button type="button" size="sm" variant="outline" disabled={!report} onClick={() => {
          try { downloadJson(exportDeviceLibrary(packages, rootKeys), scopeName + "-结构设备库.json"); setError(""); }
          catch (cause) { setError(cause instanceof Error ? cause.message : "结构设备库未能导出。"); }
        }}><Download />导出结构设备库</Button>
      </div>
    </div>
    {(error || outcome.issue) && <p role="alert" className="break-all text-sm text-destructive">{error || outcome.issue}</p>}
    {report && <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-y py-2 text-sm">
        <span>已确认 <strong className="mono text-base text-primary" aria-label="最小件总数量">{report.leafQuantity}</strong> 件最小件</span>
        <span className="text-muted-foreground">{counts.leaf} 种修订</span>
        {!report.complete && <span className="text-xs text-amber-300">{counts.unknown + counts.missing} 种修订待补或缺失，已列于表中</span>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[min(100%,14rem)] flex-1">
          <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="筛选基本件"
            type="search"
            placeholder="按部件名称、厂商、型号或修订搜索"
            value={query}
            onChange={e => setQuery(e.target.value)}
            className="h-9 pl-8 pr-8 text-xs"
          />
          {query && (
            <button
              type="button"
              aria-label="清空基本件搜索"
              onClick={() => setQuery("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <X size={13} />
            </button>
          )}
        </div>
        <div role="group" aria-label="按明细状态筛选" className="flex flex-wrap items-center gap-1">
          {([
            ["all", "全部", counts.all],
            ["leaf", "最小件", counts.leaf],
            ["unknown", "缺明细", counts.unknown],
            ["missing", "缺修订", counts.missing],
          ] as const).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              aria-pressed={statusFilter === key}
              onClick={() => setStatusFilter(key)}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors ${
                statusFilter === key
                  ? "border-primary/45 bg-primary/15 font-medium text-primary"
                  : "border-border bg-background/50 text-muted-foreground hover:text-foreground"
              }`}
            >
              <span>{label}</span>
              <span className="mono text-[11px] opacity-80">{count}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="thin-scrollbar max-h-[31rem] overflow-y-auto rounded-md border">
        <table className="w-full table-fixed border-collapse text-left text-xs" aria-label="最小件与待补物料用量">
          <thead className="sticky top-0 z-10 bg-secondary text-muted-foreground"><tr>
            <th className="p-2 font-medium">部件与修订</th><th className="w-[20%] px-1 py-2 text-right font-medium">数量</th><th className="w-[24%] px-2 py-2 font-medium">明细状态</th>
          </tr></thead>
          <tbody>{rows.map(row => {
            const [maker, model, revision] = deviceIdentity(row.packageKey, installed.get(row.packageKey));
            const label = labels.get(row.packageKey) || model, selected = selectedKey === row.packageKey;
            return <Fragment key={row.packageKey}><tr className="border-t align-top transition-colors hover:bg-accent/25">
              <th scope="row" className="p-2 font-normal"><button type="button" aria-expanded={selected}
                aria-label={`查看 ${model} 用量来源`} onClick={() => setSelectedKey(selected ? "" : row.packageKey)}
                className="flex min-w-0 items-start gap-1 text-left font-medium text-foreground hover:text-primary">
                <ChevronDown aria-hidden="true" size={13} className={`mt-0.5 shrink-0 transition-transform ${selected ? "" : "-rotate-90"}`} /><span className="break-all">{label}</span>
              </button><span className="mt-1 block break-all text-muted-foreground">{[maker, model, revision && "@" + revision].filter(Boolean).join(" · ")}</span>
              {row.netMassKg !== undefined && <span className="block font-mono text-emerald-300">单件净重 {(row.netMassKg * 1000).toFixed(3)} g</span>}</th>
              <td className="break-all px-1 py-2 text-right font-mono tabular-nums">{row.quantity}</td>
              <td className="break-words px-2 py-2">
                <span className={`status-pill ${statusPills[row.status]}`}>{states[row.status]}</span>
              </td>
            </tr>{selected && <tr className="border-t"><td colSpan={3} className="bg-secondary/35 px-3 py-2">
              <p className="mb-1 text-muted-foreground">各设备用量 · 选择后定位到首个安装槽位</p>
              <div className="flex flex-wrap gap-x-4 gap-y-2">{contributions.map(c => <button key={c.item.id} type="button"
                onClick={() => onLocate(c.item.id, c.path)} className="rounded-sm break-all text-left text-primary underline underline-offset-2">{c.item.label} · {c.quantity} 件</button>)}</div>
            </td></tr>}</Fragment>;
          })}</tbody>
        </table>
        {!rows.length && <p role="status" className="p-3 text-sm text-muted-foreground">当前筛选没有匹配的部件。</p>}
      </div>
    </>}
  </section>;
}
