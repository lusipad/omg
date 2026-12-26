import { useState } from "react";
import { Download, Drill, PackagePlus } from "lucide-react";
import { partsBomToCsv } from "@contracts/device-composition";
import type { FactoryLayout, FactoryResource } from "@contracts/factory";
import { configureMachining, machiningParts } from "@contracts/machining";
import { CUTTING_TOOLS, DEFAULT_CUT, MATERIALS, STOCK_BLANKS } from "@contracts/machining-spec";
import { packageKey, type DevicePackage } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { downloadBlob } from "@/lib/download";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

export type CutDraft = { toolKey: string; stockKey: string; rpm: string };
type Props = {
  workspace: TwinWorkspace; layout: FactoryLayout; resource: FactoryResource;
  draft?: CutDraft; busy: boolean; unsaved?: boolean;
  onEdit: (draft?: CutDraft) => void;
  onApply: (workspace: TwinWorkspace, layout: FactoryLayout) => void;
  onPreview?: (csv: string, name: string, packages: DevicePackage[]) => void;
};
const field = "h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm";

export default function CncCutSetup({ workspace, layout, resource, draft, busy, unsaved, onEdit, onApply, onPreview }: Props) {
  const [error, setError] = useState("");
  const active = resource.machining;
  const base = active ?? DEFAULT_CUT;
  const value = draft ?? { ...base, rpm: String(base.rpm) };
  const tool = CUTTING_TOOLS.find(t => t.key === value.toolKey);
  const stock = STOCK_BLANKS.find(s => s.key === value.stockKey);
  const installed = active && !draft && stock && tool;
  function edit(change: Partial<CutDraft>) {
    setError("");
    onEdit({ ...value, ...change });
  }
  function apply(unload = false) {
    try {
      const next = configureMachining(workspace, layout, resource.id, unload ? undefined : { ...value, rpm: Number(value.rpm) });
      onApply(next.workspace, next.layout);
      onEdit(undefined);
      setError("");
    } catch (cause) { setError((cause as Error).message); }
  }
  function exportBill(preview: boolean) {
    if (!active) return;
    const rows = machiningParts(active);
    const name = `${layout.name}-工序-BOM.csv`;
    if (preview && onPreview) {
      const used = workspace.packages.filter(p => rows.some(row => row.packageKey === packageKey(p)));
      onPreview(partsBomToCsv(rows, "preview"), name, used);
    } else downloadBlob("\uFEFF" + partsBomToCsv(rows), name, "text/csv;charset=utf-8");
  }
  return <section aria-label="刀具与工件" className="surface col-span-full min-w-0 space-y-4 p-4 sm:p-5">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <h3 className="flex items-center gap-2 font-semibold"><Drill className="size-4 text-primary" />刀具与工件</h3>
      <span role="status" className={installed ? "text-xs text-emerald-300" : "text-xs text-amber-300"}>
        {installed ? "已装夹 · 按实装刀坯加工" : draft ? "选件待确认" : "未装夹 · 当前仅预演轨迹"}
      </span>
    </div>
    <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1.1fr_.8fr]">
      <label className="min-w-0"><span className="field-label">平底铣刀</span>
        <select aria-label="平底铣刀" className={field} value={value.toolKey} onChange={e => edit({ toolKey: e.target.value })}>
          {CUTTING_TOOLS.map(t => <option key={t.key} value={t.key}>{t.model}</option>)}
        </select>
      </label>
      <label className="min-w-0"><span className="field-label">毛坯材料</span>
        <select aria-label="毛坯材料" className={field} value={stock?.material.name ?? ""} onChange={e =>
          edit({ stockKey: STOCK_BLANKS.find(s => s.material.name === e.target.value && s.size === stock?.size)?.key ?? DEFAULT_CUT.stockKey })}>
          {MATERIALS.map(m => <option key={m.name}>{m.name}</option>)}
        </select>
      </label>
      <label className="min-w-0"><span className="field-label">毛坯尺寸 · X × Y × Z</span>
        <select aria-label="毛坯尺寸" className={field} value={value.stockKey} onChange={e => edit({ stockKey: e.target.value })}>
          {STOCK_BLANKS.filter(s => s.material === stock?.material).map(s => <option key={s.key} value={s.key}>{s.size}</option>)}
        </select>
      </label>
      <label className="min-w-0"><span className="field-label">主轴目标转速 (rpm)</span>
        <Input type="number" min="1" step="100" className="h-10" value={value.rpm} onChange={e => edit({ rpm: e.target.value })} />
      </label>
    </fieldset>
    {stock && tool && <div className="grid gap-2 text-xs leading-5 text-muted-foreground sm:grid-cols-2">
      <div className="rounded-lg border bg-background/40 p-3">
        <strong className="text-foreground">周转刀具 ×1</strong> · 修订 {tool.revision} · {(tool.massKg * 1000).toFixed(2)} g
        <p>柄径 {tool.shankMm} mm · 有效刃长 {tool.fluteMm} mm · 随 Z 轴升降</p>
      </div>
      <div className="rounded-lg border bg-background/40 p-3">
        <strong className="text-foreground">每件耗用板坯 ×1</strong> · 修订 {stock.revision} · {(stock.massKg * 1000).toFixed(2)} g
        <p>夹持宽 {stock.heightMm} mm · 比能假设 {stock.material.energyJMm3} J/mm³ · 随 Y 轴移动</p>
      </div>
    </div>}
    {installed && tool.diameterMm === 4 && <p className="text-xs leading-5 text-muted-foreground">
      换刀会保留原刀路。加工 Ø30 mm 圆槽时，可在专业加工台的“编辑 G 代码”中载入 Ø4 圆槽示例。
    </p>}
    {error && <p role="alert" className="break-words text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap items-center gap-2">
      {!installed && <Button disabled={busy} onClick={() => apply()}>{unsaved ? "保存机床并装夹" : active ? "应用工序变更" : "装刀并夹紧毛坯"}</Button>}
      {draft && <Button disabled={busy} variant="ghost" onClick={() => { onEdit(undefined); setError(""); }}>取消变更</Button>}
      {installed && <>
        <Button size="sm" variant="outline" onClick={() => exportBill(false)}><Download />导出工序 BOM</Button>
        {onPreview && <Button size="sm" variant="outline" onClick={() => exportBill(true)}><PackagePlus />工序用料入库</Button>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => apply(true)}>卸刀并松夹</Button>
      </>}
      <span className="text-xs leading-5 text-muted-foreground">工序用料单独核算。每次运行从新毛坯开始。</span>
    </div>
  </section>;
}
