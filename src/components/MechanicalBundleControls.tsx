import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, Package, PackagePlus, RotateCcw } from "lucide-react";
import { exportMechanicalBundle, mechanicalSubassembly, type MechanicalAssembly, type MechanicalBundle } from "@contracts/mechanical-assembly";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { downloadJson } from "@/lib/download";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Props = { workspace: TwinWorkspace; assembly: MechanicalAssembly | null; onInstallBundle: (bundle: MechanicalBundle) => void };
const fields = [
  ["manufacturer", "制作者或厂商", "如：自研工位 / 厂商名"],
  ["model", "子装配型号", "如：XY-Stage-200"],
  ["revision", "子装配修订", "如：R1.0"],
] as const;

export default function MechanicalBundleControls({ workspace, assembly, onInstallBundle }: Props) {
  const [root, setRoot] = useState("");
  const [identity, setIdentity] = useState({ manufacturer: "", model: "", revision: "" });
  const [message, setMessage] = useState({ error: "", notice: "" });

  const scoped = useMemo(() => {
    try {
      return { value: assembly && root ? mechanicalSubassembly(assembly, root) : assembly, error: "" };
    } catch (cause) {
      return { value: null, error: cause instanceof Error ? cause.message : "无法选取这棵子树。" };
    }
  }, [assembly, root]);

  const activeCommandCount = scoped.value ? Object.keys(scoped.value.commands).length : 0;
  const nodeCount = scoped.value?.nodes.length ?? 0;
  const hasDirtyInput = Boolean(root || identity.manufacturer || identity.model || identity.revision || message.error || message.notice);
  const identityComplete = fields.every(([field]) => identity[field].trim().length > 0);

  function resetForm() {
    setRoot("");
    setIdentity({ manufacturer: "", model: "", revision: "" });
    setMessage({ error: "", notice: "" });
  }

  function pack(install: boolean) {
    try {
      if (!scoped.value) throw new Error(scoped.error || "请先补全装配定义。");
      for (const [field, label] of fields) if (!identity[field].trim()) throw new Error(`请填写${label}。`);
      const bundle = exportMechanicalBundle(workspace, scoped.value, identity);
      if (install) onInstallBundle(bundle);
      else downloadJson(bundle, `${identity.model}-${identity.revision}.mechanical-bundle.json`);
      setMessage({ error: "", notice: install ? "子装配及其依赖已加入设备库。" : "已导出含依赖设备的子装配包。" });
    } catch (cause) {
      setMessage({ error: cause instanceof Error ? cause.message : "封装失败，请核对设备与安装点。", notice: "" });
    }
  }

  return (
    <details className="surface min-w-0 p-4 sm:p-5">
      <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm font-semibold">
        <span className="inline-flex items-center gap-2">
          <Package className="h-4 w-4 text-primary" />
          封装子装配
        </span>
        <span className="flex flex-wrap items-center gap-2 text-[11px] font-normal text-muted-foreground">
          {scoped.value ? (
            <>
              <span className="mono rounded border border-border/80 bg-background/70 px-2 py-0.5 tabular-nums">
                {nodeCount} 节点 · {activeCommandCount} 关节指令
              </span>
              <span className="inline-flex items-center gap-1 rounded border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-200">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                子树合法
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1 rounded border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-amber-200">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              待补齐范围
            </span>
          )}
        </span>
      </summary>

      <div className="mt-4 space-y-4 border-t border-border/70 pt-4">
        <p className="text-xs leading-5 text-muted-foreground">
          子装配以所选根的输入为基底，将当前输出安装点公开为 <code className="mono rounded bg-muted px-1 py-0.5 text-[11px] text-foreground">out</code>。导出的包包含所需设备，可在另一工程中直接导入。
        </p>

        {/* 封装范围与状态摘要 */}
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(15rem,0.9fr)] lg:items-end">
          <label className="block min-w-0">
            <span className="field-label">封装范围</span>
            <select
              aria-label="封装范围"
              className="h-9 w-full rounded-md border bg-background px-2.5 text-sm outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/15"
              value={root}
              onChange={(e) => {
                setRoot(e.target.value);
                setMessage({ error: "", notice: "" });
              }}
            >
              <option value="">整个装配</option>
              {root && !assembly?.nodes.some((n) => n.id === root) && <option value={root}>{root}（实例待核对）</option>}
              {assembly?.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.id} 及其后代
                </option>
              ))}
            </select>
          </label>

          <div
            className={cn(
              "surface-inset flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs",
              scoped.error ? "border-amber-400/35 bg-amber-500/[0.06]" : "border-border/75",
            )}
          >
            {scoped.value ? (
              <>
                <span className="text-muted-foreground">公开输出口</span>
                <span className="mono truncate text-foreground">
                  {scoped.value.output.node} / {scoped.value.output.mount || "未指定"} → out
                </span>
              </>
            ) : (
              <span className="flex items-center gap-1.5 text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{scoped.error || "装配尚未就绪"}</span>
              </span>
            )}
          </div>
        </div>

        {/* 标识字段 */}
        <div className="grid gap-3 sm:grid-cols-3">
          {fields.map(([field, label, placeholder]) => (
            <label className="min-w-0" key={field}>
              <span className="field-label">
                <span>{label}</span>
                {!identity[field].trim() && <span className="text-[10px] font-normal text-muted-foreground">必填</span>}
              </span>
              <Input
                value={identity[field]}
                placeholder={placeholder}
                className={field === "revision" ? "mono" : undefined}
                onChange={(e) => {
                  setIdentity({ ...identity, [field]: e.target.value });
                  setMessage({ error: "", notice: "" });
                }}
              />
            </label>
          ))}
        </div>

        {scoped.error && (
          <p className="flex items-start gap-2 rounded-md border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{scoped.error}</span>
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!scoped.value} onClick={() => pack(false)}>
              <Download className="h-3.5 w-3.5" />
              导出子装配包
            </Button>
            <Button size="sm" variant={scoped.value && identityComplete ? "default" : "outline"} disabled={!scoped.value} onClick={() => pack(true)}>
              <PackagePlus className="h-3.5 w-3.5" />
              安装到设备库
            </Button>
          </div>
          <Button size="sm" variant="ghost" disabled={!hasDirtyInput} onClick={resetForm}>
            <RotateCcw className="h-3.5 w-3.5" />
            复位填写
          </Button>
        </div>

        {message.error && (
          <p role="alert" className="flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-red-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />
            <span>{message.error}</span>
          </p>
        )}
        {message.notice && (
          <p role="status" className="flex items-start gap-2 rounded-md border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>{message.notice}</span>
          </p>
        )}
      </div>
    </details>
  );
}
