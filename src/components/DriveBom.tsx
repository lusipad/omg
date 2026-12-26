import { useState } from "react";
import { ArrowLeft, ChevronRight, Download, Package, PackagePlus } from "lucide-react";
import { compositionKind, deviceCompositionClosure, getDeviceParts, machinedBomMass, partsBomToCsv, rollupDeviceParts, type DevicePart } from "@contracts/device-composition";
import { packageKey } from "@contracts/twin-device";
import { machiningParts } from "@contracts/machining";
import type { MachiningSettings } from "@contracts/machining-spec";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { compositionTrail, deviceIdentity } from "@/lib/device-composition-view";
import { downloadBlob } from "@/lib/download";
import { Button } from "./ui/button";

const statusLabel = { assembly: "总成", leaf: "最小件", unknown: "待补明细", missing: "缺少修订" };

type BomSource = { rootKey: string; draft?: never } | { draft: { title: string; parts: DevicePart[] }; rootKey?: never };

export default function DriveBom({ workspace, rootKey = "", draft, machining, onPreview }: BomSource & {
  workspace: TwinWorkspace;
  machining?: MachiningSettings;
  onPreview: (csv: string, name: string, packages: TwinWorkspace["packages"]) => void;
}) {
  const [path, setPath] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [includeSetup, setIncludeSetup] = useState(false);
  const installed = new Map(workspace.packages.map(pkg => [packageKey(pkg), pkg]));
  const root = { id: "root", label: draft?.title ?? deviceIdentity(rootKey)[1], packageKey: rootKey, quantity: 1 };
  const first = draft?.parts.find(slot => slot.id === path[0]);
  const draftRoot = draft && !first;
  const trail = compositionTrail(installed, first ?? root, first ? path.slice(1) : path);
  const current = trail.at(-1)!;
  const mounted = !path.length && includeSetup && machining;
  const structural = draftRoot ? draft.parts : current.device ? getDeviceParts(current.device) : [];
  const slots = mounted ? [...machiningParts(mounted), ...structural] : structural;
  const groups = new Map<string, DevicePart[]>();
  for (const slot of slots) {
    const group = groups.get(slot.packageKey);
    if (group) group.push(slot);
    else groups.set(slot.packageKey, [slot]);
  }

  const report = expanded || !slots.length
    ? rollupDeviceParts(workspace.packages, draftRoot || mounted ? slots : [{ packageKey: current.packageKey, quantity: 1 }])
    : undefined;
  const rows = report
    ? report.rows.map(row => ({ ...row, quantity: String(BigInt(row.quantity) * current.cumulative) }))
    : Array.from(groups, ([key, group]) => {
      const device = installed.get(key);
      const status = device ? compositionKind(device) : "missing" as const;
      const count = group.reduce((sum, slot) => sum + BigInt(slot.quantity), 0n);
      const label = group.map(slot => slot.label).join("、");
      return { packageKey: key, label, status, quantity: String(count * current.cumulative), ...machinedBomMass(device) };
    });
  const quantity = report ? BigInt(report.leafQuantity) * current.cumulative : rows.reduce((sum, row) => sum + BigInt(row.quantity), 0n);
  const unsafe = rows.some(row => !Number.isSafeInteger(Number(row.quantity)));
  const title = (first ? [root, ...trail] : trail).map(node => node.label).join(" / ") + (mounted ? " · 含工序用料" : "");
  const name = `${title}-${draftRoot ? "装配中" : current.device?.revision ?? "缺少修订"}-${report ? "最小件" : "本层"}-BOM.csv`;

  function preview() {
    const { packages } = deviceCompositionClosure(workspace.packages, rows.map(row => row.packageKey));
    onPreview(partsBomToCsv(rows, "preview"), name, packages);
  }

  return (
    <section className="surface min-w-0 space-y-3 p-3 text-xs sm:p-4" aria-label="物料清单 BOM">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-semibold"><Package className="size-4 text-primary" />物料清单 BOM</h3>
        {machining && path.length === 0 && <label className="inline-flex cursor-pointer items-center gap-1.5">
          <input type="checkbox" checked={includeSetup} onChange={e => setIncludeSetup(e.target.checked)} />计入刀具和毛坯
        </label>}
        {path.length > 0 && <Button type="button" variant="ghost" size="sm" onClick={() => {
          setPath(path.slice(0, -1));
          setExpanded(false);
        }}><ArrowLeft />返回上层</Button>}
      </div>
      <p aria-live="polite" className="break-all text-muted-foreground">
        {title} · {draftRoot ? "装配中，仅统计已装件" : `修订 ${current.device?.revision ?? "缺失"}`}{current.cumulative > 1n && ` ×${current.cumulative}`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {slots.length > 0 && <>
          <Button type="button" size="sm" variant={expanded ? "outline" : "default"} aria-pressed={!expanded} onClick={() => setExpanded(false)}>本层用量</Button>
          <Button type="button" size="sm" variant={expanded ? "default" : "outline"} aria-pressed={expanded} onClick={() => setExpanded(true)}>最小件汇总</Button>
        </>}
        <span className="break-all text-muted-foreground">{rows.length} 种 · {report && "已确认 "}{String(quantity)} 件</span>
      </div>
      <ul key={title + expanded} className="thin-scrollbar max-h-80 divide-y overflow-y-auto rounded-lg border bg-background/40">
        {rows.map(row => {
          const [maker, model, revision] = deviceIdentity(row.packageKey);
          const pending = row.status === "missing" || row.status === "unknown";
          return (
            <li key={row.packageKey} className="space-y-1.5 p-2.5">
              <div className="flex items-baseline justify-between gap-2 break-all">
                <strong className="text-sm">{model}</strong>
                <strong className="max-w-[45%] font-mono text-primary">×{row.quantity}</strong>
              </div>
              <p className="break-all text-muted-foreground">
                {"label" in row && row.status !== "assembly" && `${row.label} · `}{maker} · 修订 {revision} ·{" "}
                <span className={pending ? "text-amber-300" : undefined}>{statusLabel[row.status]}</span>
              </p>
              {row.netMassKg !== undefined && <p className="font-mono text-emerald-300">单件净重 {(row.netMassKg * 1000).toFixed(3)} g</p>}
              {row.status === "assembly" && <div className="flex flex-wrap gap-1.5">
                {groups.get(row.packageKey)?.map(slot => (
                  <button key={slot.id} type="button" onClick={() => setPath([...path, slot.id])}
                    className="inline-flex min-h-8 min-w-0 items-center gap-1 rounded-md border bg-card px-2 text-left text-primary hover:border-primary">
                    <span className="break-all">{slot.label}{slot.quantity > 1 && ` ×${slot.quantity}`}</span>
                    <ChevronRight className="size-3.5 shrink-0" />
                  </button>
                ))}
              </div>}
            </li>
          );
        })}
      </ul>
      {report && !report.complete && <p className="text-amber-300">待补明细和缺失修订未计入已确认件数。</p>}
      {unsafe && <p className="text-amber-300">用量超出物料库的精确整数范围，请导出 CSV 核对。</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={!rows.length || unsafe} onClick={preview}><PackagePlus />预览入库</Button>
        <Button type="button" size="sm" variant="outline" disabled={!rows.length}
          onClick={() => downloadBlob("\uFEFF" + partsBomToCsv(rows), name, "text/csv;charset=utf-8")}><Download />导出 CSV</Button>
      </div>
    </section>
  );
}
