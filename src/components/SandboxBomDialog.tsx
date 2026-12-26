import { useState } from "react";
import { Download, LocateFixed, Package, PackagePlus } from "lucide-react";
import { compositionKind, deviceCompositionClosure, getDeviceParts, partsBomToCsv, rollupDeviceParts } from "@contracts/device-composition";
import type { MechanicalAssembly } from "@contracts/mechanical-assembly";
import { extractSandboxBomSummary, labelForSandboxMount, REAL_VENDOR_BOM_PRESETS, sandboxBomToCsv } from "@contracts/sandbox-challenges";
import { packageKey } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { deviceIdentity } from "@/lib/device-composition-view";
import { downloadBlob } from "@/lib/download";
import { resolvePmsmFeedAxis, type PmsmPartSelection } from "@/lib/pmsm-feed-journey";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

type Props = {
  workspace: TwinWorkspace;
  assembly: MechanicalAssembly;
  motorSelection?: PmsmPartSelection;
  massKg: number;
  costCny: number;
  error: string;
  onClose: () => void;
  onLocate: (nodeId: string) => void;
  onReplace: (nodeId: string, preset: string) => void;
  onPreview: (csv: string, name: string, packages: TwinWorkspace["packages"]) => void;
  onCreateDevice: () => void;
};

const partStatus = { leaf: "最小件", unknown: "待补明细", missing: "缺少修订" };

export default function SandboxBomDialog({
  workspace, assembly, motorSelection, massKg, costCny, error, onClose, onLocate, onReplace, onPreview, onCreateDevice,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const motor = motorSelection && resolvePmsmFeedAxis(motorSelection);
  const motorParts = motor && getDeviceParts(motor.motorPackage);
  const rows = motor ? [] : extractSandboxBomSummary(workspace, assembly);
  const roots = motorParts ?? rows;
  const catalog = motor?.workspace.packages ?? workspace.packages;
  const installed = new Map(catalog.map(pkg => [packageKey(pkg), pkg]));
  const labels = new Map(assembly.nodes.map(node => {
    const position = node.parent ? labelForSandboxMount(node.parent.mount) : "基准件";
    const label = node.label && node.label !== installed.get(node.packageKey)?.model ? node.label : position;
    return [node.id, label];
  }));
  const hasAssembly = roots.some(row => {
    const pkg = installed.get(row.packageKey);
    return pkg && compositionKind(pkg) === "assembly";
  });
  const parts = expanded && hasAssembly ? rollupDeviceParts(catalog, roots) : undefined;
  const detail = parts?.rows ?? motorParts;
  const title = motor ? `${motor.motorPackage.model} · ${motor.revisionTag}` : assembly.name;
  const name = `${title}-${parts ? "子件" : "装配"}-BOM.csv`;
  const csv = (target: "download" | "preview") => detail ? partsBomToCsv(detail, target) : sandboxBomToCsv(rows, target);
  const count = detail?.length ?? rows.length;
  const hasMachinedPart = rows.some(row => row.netMassKg !== undefined);
  const quantity = parts ? `已确认最小件 ${parts.leafQuantity}` : roots.reduce((sum, row) => sum + row.quantity, 0);
  const unsafeQuantity = parts?.rows.some(row => !Number.isSafeInteger(Number(row.quantity)));

  function preview() {
    const keys = (detail ?? rows).map(row => row.packageKey);
    const { packages } = deviceCompositionClosure(catalog, keys);
    onClose();
    onPreview(csv("preview"), name, packages);
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto p-4 sm:max-w-3xl sm:p-6">
        <DialogHeader className="pr-5 text-left">
          <DialogTitle className="flex items-center gap-2">
            <Package className="size-5 shrink-0 text-primary" /> 物料清单 BOM
          </DialogTitle>
          <DialogDescription className="break-words">
            {title} · {parts ? "按安装数量逐层展开，不重复计入父总成。" : motor
              ? "按试跑选件汇总，仅含电机内部零件。"
              : "按设备修订合并。点击安装位置回到拼装，换型只影响对应位置。"}
          </DialogDescription>
        </DialogHeader>
        {hasAssembly && (
          <div className="flex gap-2">
            <Button size="sm" variant={parts ? "outline" : "default"} aria-pressed={!parts} onClick={() => setExpanded(false)}>装配用量</Button>
            <Button size="sm" variant={parts ? "default" : "outline"} aria-pressed={!!parts} onClick={() => setExpanded(true)}>展开子件</Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted-foreground">
          <strong className="text-foreground">{count} 种 · {quantity} 件</strong>
          {!detail && count > 0 && <>
            <span>估算质量 {massKg.toFixed(hasMachinedPart ? 6 : 2)} kg</span>
            {hasMachinedPart ? <span>加工成本未标定</span>
              : <span>估算成本 <strong className="text-primary">¥{costCny}</strong></span>}
          </>}
          {parts && !parts.complete && <span className="text-amber-300">待补明细和缺失修订未计入最小件总数</span>}
        </div>
        <ul className="thin-scrollbar max-h-[48dvh] divide-y overflow-y-auto rounded-lg border bg-card/50 text-xs">
          {!count && <li className="p-5 text-center text-muted-foreground">放置第一件基准件后，这里会显示用量和安装位置。</li>}
          {detail ? detail.map(row => {
            const [maker, model, revision] = deviceIdentity(row.packageKey);
            return (
              <li key={row.packageKey} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0 break-words">
                  <strong className="text-sm">{model}</strong>
                  <p className="mt-1 text-muted-foreground">{maker} · 修订 {revision} · {"label" in row ? row.label : partStatus[row.status]}</p>
                  {"netMassKg" in row && row.netMassKg !== undefined && <p className="mt-1 font-mono text-emerald-300">单件净重 {(row.netMassKg * 1000).toFixed(3)} g</p>}
                </div>
                <strong className="break-all font-mono">×{row.quantity}</strong>
              </li>
            );
          }) : rows.map(row => (
            <li key={row.packageKey} className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] sm:items-center">
              <div className="break-words">
                <div className="flex items-baseline justify-between gap-3">
                  <strong className="text-sm">{row.model}</strong>
                  <strong className="shrink-0 font-mono text-primary">×{row.quantity}</strong>
                </div>
                <p className="mt-1 text-muted-foreground">{row.manufacturer} · 修订 {row.revision || "缺失"}{row.hasRealBehavior && " · 已绑定模型"}</p>
                <p className="mt-1 text-muted-foreground">{row.shapeLabel} · {row.dimensionsText}</p>
                {row.netMassKg !== undefined && <p className="mt-1 font-mono text-emerald-300">单件净重 {(row.netMassKg * 1000).toFixed(3)} g</p>}
              </div>
              <div className="flex min-w-0 flex-wrap gap-1.5 sm:pl-4">
                {row.nodeIds.map(id => (
                  <div key={id} className="flex max-w-full flex-wrap items-center gap-1">
                    <button type="button" title={id} aria-label={`定位 ${labels.get(id)} (${id})`} onClick={() => onLocate(id)}
                      className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border bg-background px-2 text-left hover:border-primary hover:text-primary">
                      <LocateFixed className="size-3.5 shrink-0 text-primary" />
                      <span className="break-all">{labels.get(id)}{row.quantity > 1 && <span className="ml-1 text-muted-foreground">{id}</span>}</span>
                    </button>
                    {row.suggestedPresetCategory && (
                      <select aria-label={`替换 ${id} 的型号`} value="" className="h-8 w-24 max-w-full rounded-md border bg-background px-1"
                        onChange={event => { if (event.target.value) onReplace(id, event.target.value); }}>
                        <option value="">更换型号</option>
                        {REAL_VENDOR_BOM_PRESETS.filter(preset => preset.category === row.suggestedPresetCategory).map(preset =>
                          <option key={preset.id} value={preset.id}>{preset.label}</option>)}
                      </select>
                    )}
                  </div>
                ))}
              </div>
            </li>
          ))}
        </ul>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        {unsafeQuantity && <p className="text-xs text-amber-300">子件数量超出物料库的精确整数范围，请导出 CSV 核对。</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!count || unsafeQuantity} onClick={preview}>
            <PackagePlus /> 预览入库
          </Button>
          <Button size="sm" variant="outline" disabled={!count} onClick={() => downloadBlob("\uFEFF" + csv("download"), name, "text/csv;charset=utf-8")}>
            <Download /> 导出 CSV
          </Button>
          <Button size="sm" variant="ghost" className="sm:ml-auto" onClick={() => { onClose(); onCreateDevice(); }}>录入自定义规格</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
