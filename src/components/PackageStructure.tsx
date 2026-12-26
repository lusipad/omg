import { lazy, Suspense, useMemo } from "react";
import { AlertTriangle, CheckCircle2, Layers } from "lucide-react";
import { deviceCompositionClosure } from "@contracts/device-composition";
import { packageKey, type DevicePackage } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";

const DeviceCompositionView = lazy(() => import("./DeviceCompositionView"));
export type ApplyDeviceRevision = (workspace: TwinWorkspace, newRootKey: string) => void;

export default function PackageStructure({ device, workspace, onApply, onEditingChange }: {
  device: DevicePackage; workspace: TwinWorkspace; onApply?: ApplyDeviceRevision; onEditingChange?: (editing: boolean) => void;
}) {
  const key = packageKey(device);
  const roots = useMemo(() => [{ id: device.model, label: device.model, packageKey: key, quantity: 1 }], [key, device.model]);
  const closureResult = useMemo(() => {
    try {
      return { closure: deviceCompositionClosure(workspace.packages, [key]), error: "" };
    } catch (cause) {
      return { closure: null, error: cause instanceof Error ? cause.message : "无法展开此设备组成。" };
    }
  }, [workspace.packages, key]);

  if (closureResult.error) {
    return (
      <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
        <p className="break-all">{closureResult.error}</p>
      </div>
    );
  }

  const totalPackages = closureResult.closure?.packages.length ?? 1;
  const missingCount = closureResult.closure?.missing.length ?? 0;

  return (
    <div className="min-w-0 space-y-3">
      <div className="surface-inset flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <Layers size={13} className="text-primary" />
            结构闭包共关联 <span className="mono">{totalPackages}</span> 个已安装修订
          </span>
          {missingCount > 0 ? (
            <span className="status-pill border-amber-500/40 bg-amber-500/10 text-amber-300">
              <AlertTriangle size={11} />缺少 {missingCount} 个子件修订
            </span>
          ) : (
            <span className="status-pill border-emerald-500/35 bg-emerald-500/10 text-emerald-300">
              <CheckCircle2 size={11} />依赖修订完整
            </span>
          )}
        </div>
        <span className="text-[11px] text-muted-foreground">
          {onApply ? "已安装修订，可直接编辑并派生新版本" : "安装前只读预览，确认安装后支持逐层编辑"}
        </span>
      </div>
      <Suspense fallback={<p role="status" className="p-3 text-sm text-muted-foreground">正在打开部件结构…</p>}>
        <DeviceCompositionView
          workspace={workspace}
          roots={roots}
          initialRootId={device.model}
          onEditingChange={onEditingChange}
          onApplyRevision={onApply && ((_id, next, root) => onApply(next, root))}
        />
      </Suspense>
    </div>
  );
}
