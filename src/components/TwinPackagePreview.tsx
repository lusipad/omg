import { useMemo, useState } from "react";
import { Box, Check, Copy, Cpu, Download, ExternalLink, GitCompareArrows, Layers, PackageCheck, Plus, Sliders } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadJson } from "@/lib/download";
import {
  capabilitiesForDevice,
  evaluateBindingReadiness,
  hasFeedRole,
  hasServoRole,
  resolveParameterChoice,
  type ReadinessStatus,
} from "@contracts/device-model-binding";
import { bundleMechanicalDevice, type MechanicalAssembly } from "@contracts/mechanical-assembly";
import { packageKey, type DevicePackage, type ModelReference } from "@contracts/twin-device";
import { installPackage, type TwinWorkspace } from "@contracts/twin-simulation";
import { getFactoryModel, resolveFactoryParameters } from "@contracts/factory";
import { compositionKind, getDeviceParts } from "@contracts/device-composition";
import { exportDeviceLibrary, motorRoleNames, previewDevicePackages } from "@/lib/device-library";
import PackageStructure, { type ApplyDeviceRevision } from "./PackageStructure";

export function FactoryRatings({ device, packages }: { device: DevicePackage; packages: readonly DevicePackage[] }) {
  const station = device.factory!;
  const model = getFactoryModel(station.modelRef);
  const bound = model && resolveFactoryParameters(device, model, new Map(packages.map(pkg => [packageKey(pkg), pkg])));
  return <div className="space-y-1 break-words text-sm">
    <p className="font-medium">{model?.label ?? "尚未安装的工厂模型"}</p>
    <p className="mono break-all text-xs text-muted-foreground">{station.modelRef.id} @ {station.modelRef.version}</p>
    {model && bound ? <dl className="grid grid-cols-2 gap-2">{model.parameters.map(p => {
      const source = bound.parameterSources[p.key];
      return <div key={p.key}><dt className="text-xs text-muted-foreground">{p.label}</dt>
        <dd>{source ? `${source.value} ${source.unit}` : "待补参数"}
          {source?.kind === "part" && <small className="block break-all text-muted-foreground">{source.path.join(" / ")} · {source.label}</small>}</dd></div>;
    })}</dl>
      : Object.entries(station.parameters).map(([key, value]) => <p key={key} className="text-xs">{key} · {value}</p>)}
    {bound?.issues.map(issue => <p key={issue} className="break-words text-xs text-amber-300">{issue}</p>)}
  </div>;
}

function describeRule(rule: DevicePackage["rules"][number], unit?: string) {
  switch (rule.op) {
    case "digitalInput":
      return `接通 > ${rule.onAbove}${unit ? " " + unit : ""}，关断 < ${rule.offBelow}${unit ? " " + unit : ""}，滤波 ${rule.filterMs} ms`;
    case "linear":
      return `输出 = 输入 × ${rule.gain} ${rule.offset < 0 ? "−" : "+"} ${Math.abs(rule.offset)}`;
    case "copy":
      return "输出跟随输入";
  }
}

export function ServoRatings({ servo }: { servo: NonNullable<DevicePackage["servo"]> }) {
  const rows = servo.kind === "drive"
    ? [["额定电流", `${servo.ratedCurrentA} A`], ["峰值电流", `${servo.peakCurrentA} A`]]
    : [
      ["额定功率", `${servo.ratedPowerW} W`],
      ["额定电流", servo.ratedCurrentA === undefined ? "资料未给出" : `${servo.ratedCurrentA} A`],
      ["额定转矩", `${servo.ratedTorqueNm} N·m`],
      ["峰值转矩", `${servo.peakTorqueNm} N·m`],
      ["额定转速", `${servo.ratedSpeedRpm} rpm`],
      ["最高转速", `${servo.maxSpeedRpm} rpm`],
      ["转子惯量", `${servo.rotorInertiaKgM2} kg·m²`],
      ["配套驱动型号", servo.compatibleDriveModels.join("、")],
    ];
  return <RatingRows rows={rows} modelRef={servo.modelRef} />;
}

export function MotorRatings({ device }: { device: DevicePackage }) {
  const model = device.motorPhysics;
  if (!model) return null;
  const rows = [["电机配合系列", model.fit], ...Object.values(device.composition?.ratings ?? {}).map(r => [r.label, `${r.value} ${r.unit}`])];
  return <RatingRows rows={rows} modelRef={model.modelRef} />;
}

export function FeedRatings({ feed }: { feed: NonNullable<DevicePackage["feed"]> }) {
  const row = feed.kind === "lead-screw" ? ["丝杠导程", `${feed.leadMmPerRev} mm/rev`] : ["工作台移动质量", `${feed.massKg} kg`];
  return <RatingRows rows={[row]} modelRef={feed.modelRef} />;
}

function RatingRows({ rows, modelRef }: { rows: string[][]; modelRef?: ModelReference }) {
  return <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-xs">
    {modelRef && <><dt className="text-muted-foreground">绑定模型</dt>
      <dd className="mono break-all">{modelRef.id} @ {modelRef.version}</dd></>}
    {rows.map(([label, value]) => <div key={label} className="contents">
      <dt className="text-muted-foreground">{label}</dt><dd className="mono break-words">{value}</dd>
    </div>)}
  </dl>;
}

export function DeviceSourceEvidence({ source }: { source: DevicePackage["source"] }) {
  return <section className="surface-inset min-w-0 p-3 sm:p-4">
    <h3 className="text-sm font-medium">资料依据</h3>
    {source.url ? <a href={source.url} target="_blank" rel="noreferrer" className="mt-2 break-words text-sm text-primary hover:underline">
      {source.title} <ExternalLink className="inline size-3.5" />
    </a> : <p className="mt-2 break-words text-sm">{source.title} · 本地资料</p>}
    {source.productUrl && source.productUrl !== source.url && <p className="mt-1">
      <a href={source.productUrl} target="_blank" rel="noreferrer" className="text-xs text-primary hover:underline">产品官网 <ExternalLink className="inline size-3" /></a>
    </p>}
    <p className="mt-1 break-words text-xs text-muted-foreground">{source.locator}</p>
    <blockquote className="mt-3 max-h-36 overflow-auto whitespace-pre-wrap break-words border-l-2 border-primary/40 pl-3 text-xs leading-6">{source.excerpt}</blockquote>
  </section>;
}

export function MechanicalDefinitionDetails({ definition, packages = [] }: { definition: MechanicalAssembly; packages?: DevicePackage[] }) {
  const types = new Map(packages.map((pkg) => [packageKey(pkg), pkg]));
  const controls = Object.entries(definition.commands);
  return <div className="space-y-2 text-xs">
    <p>装配输出 · <span className="mono break-all">{definition.output.node || "待选节点"} / {definition.output.mount || "待选安装点"}</span></p>
    <div className="max-h-48 overflow-auto rounded-md border">
      <table aria-label="机械装配节点与父安装点" className="w-full table-fixed border-collapse text-left">
        <thead className="sticky top-0 bg-muted"><tr><th scope="col" className="p-2">节点</th><th scope="col" className="p-2">设备修订</th><th scope="col" className="p-2">父节点 / 安装点</th></tr></thead>
        <tbody>{definition.nodes.map((node) => {
          const pkg = types.get(node.packageKey);
          return <tr key={node.id} className="border-t align-top"><th scope="row" className="break-all p-2 font-medium">{node.id}</th>
            <td className="break-all p-2">{pkg ? [pkg.manufacturer, pkg.model, pkg.revision].join(" · ") : node.packageKey || "待选设备修订"}
              {node.materialId && <p className="mt-1 text-muted-foreground">BOM · {node.materialId}</p>}</td>
            <td className="break-all p-2">{node.parent ? (node.parent.node || "待选父节点") + " / " + (node.parent.mount || "待选安装点") : "根节点"}</td></tr>;
        })}</tbody>
      </table>
    </div>
    {controls.length > 0 && <details className="rounded-md border px-3 py-2">
      <summary className="cursor-pointer font-medium">关节控制量（{controls.length}，按各关节单位）</summary>
      <dl className="mt-2 grid max-h-32 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 overflow-auto">
        {controls.map(([path, value]) => <div key={path} className="contents"><dt className="mono break-all">{path}</dt><dd>{value}</dd></div>)}
      </dl>
    </details>}
  </div>;
}

export function MechanicalDetails({ mechanics }: { mechanics: NonNullable<DevicePackage["mechanics"]> }) {
  if (mechanics.kind === "assembly") return <section aria-label="封装的子装配" className="space-y-2">
    <h3 className="text-sm font-medium">子装配 · {mechanics.assembly.name}</h3>
    <p className="text-xs text-muted-foreground">{mechanics.assembly.nodes.length} 个节点，对外输出安装点为 <span className="mono">out</span>。</p>
    <MechanicalDefinitionDetails definition={mechanics.assembly} />
  </section>;
  const joint = mechanics.joint;
  const mounts = [{ direction: "输入", id: "input", pose: mechanics.input }, ...mechanics.outputs.map((pose) => ({ direction: "可观察输出", id: pose.id, pose }))];
  return <section aria-label="机械接口与关节" className="space-y-2">
    <h3 className="text-sm font-medium">机械接口与关节</h3>
    {joint.type === "fixed" ? <p className="text-xs">固定连接</p> : <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      <span>{joint.type === "hinge" ? "旋转关节 · 角度控制" : "移动关节 · 位移控制"}</span>
      <span>本地轴向 [{joint.axis.join(", ")}]</span><span>控制范围 {joint.range[0]} 至 {joint.range[1]} {joint.unit}</span>
    </div>}
    <div className="max-h-52 overflow-auto rounded-md border"><table aria-label="机械安装点坐标" className="w-full table-fixed border-collapse text-left text-xs">
      <thead className="sticky top-0 bg-muted"><tr><th scope="col" className="p-2">安装点</th><th scope="col" className="p-2">XYZ（mm）</th><th scope="col" className="p-2">四元数 WXYZ</th></tr></thead>
      <tbody>{mounts.map(({ direction, id, pose }) => <tr key={direction + id} className="border-t">
        <th scope="row" className="break-all p-2 font-medium">{direction} · {id}</th>
        <td className="mono break-all p-2">[{pose.positionMm.join(", ")}]</td><td className="mono break-all p-2">[{pose.quatWxyz.join(", ")}]</td></tr>)}</tbody>
    </table></div>
  </section>;
}

const readinessLabels: Record<ReadinessStatus, { label: string; className: string }> = {
  ready: { label: "已就绪", className: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300" },
  ready_with_assumptions: { label: "含试算假设", className: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
  pending: { label: "待确认选件", className: "border-amber-500/40 bg-amber-500/10 text-amber-300" },
  incomplete: { label: "缺少参数", className: "border-destructive/45 bg-destructive/15 text-destructive" },
  uninstalled_model: { label: "未安装模型", className: "border-destructive/45 bg-destructive/15 text-destructive" },
};

function collectCoreSummaryText(device: DevicePackage) {
  const lines = [
    `设备包 ID: ${packageKey(device)}`,
    `身份: ${device.manufacturer} · ${device.model} @ ${device.revision}`,
    `来源: ${device.source.title} (${device.source.locator})${device.source.url ? ` ${device.source.url}` : ""}`,
  ];
  if (device.ports.length) lines.push(`端口与规则: ${device.ports.length} 个端口，${device.rules.length} 条规则`);
  if (device.composition) {
    lines.push(`结构类型: ${device.composition.kind === "assembly" ? `装配件（${device.composition.parts.length} 槽位）` : "最小件"}`);
    for (const r of Object.values(device.composition.ratings ?? {})) {
      lines.push(`- ${r.label}: ${r.value} ${r.unit}`);
    }
  }
  if (device.servo) {
    if (device.servo.kind === "drive") {
      lines.push(`伺服驱动器: 额定 ${device.servo.ratedCurrentA} A / 峰值 ${device.servo.peakCurrentA} A`);
    } else {
      lines.push(`伺服电机: ${device.servo.ratedPowerW} W, 额定转矩 ${device.servo.ratedTorqueNm} N·m, 峰值 ${device.servo.peakTorqueNm} N·m, 额定转速 ${device.servo.ratedSpeedRpm} rpm, 惯量 ${device.servo.rotorInertiaKgM2} kg·m²`);
    }
  }
  if (device.feed) {
    lines.push(device.feed.kind === "lead-screw" ? `丝杠导程: ${device.feed.leadMmPerRev} mm/rev` : `移动质量: ${device.feed.massKg} kg`);
  }
  if (device.factory) {
    lines.push(`工厂模型: ${device.factory.modelRef.id} @ ${device.factory.modelRef.version}`);
  }
  if (device.motorPhysics) {
    lines.push(`电机模型: ${device.motorPhysics.modelRef.id} @ ${device.motorPhysics.modelRef.version} (${device.motorPhysics.fit})`);
  }
  if (device.modelBindings?.length) {
    lines.push(`绑定求解模型: ${device.modelBindings.map(b => `${b.modelRef.id}@${b.modelRef.version}`).join(", ")}`);
  }
  return lines.join("\n");
}

function RevisionComparisonCard({ device, peers }: { device: DevicePackage; peers: readonly DevicePackage[] }) {
  const [peerKey, setPeerKey] = useState(() => packageKey(peers[0]));
  const baseline = peers.find(p => packageKey(p) === peerKey) ?? peers[0];
  if (!baseline) return null;

  const currParts = getDeviceParts(device);
  const baseParts = getDeviceParts(baseline);
  const diffs: { field: string; before: string; after: string }[] = [];

  if (baseline.ports.length !== device.ports.length || baseline.rules.length !== device.rules.length) {
    diffs.push({
      field: "端口 / 行为规则",
      before: `${baseline.ports.length} 端口 · ${baseline.rules.length} 规则`,
      after: `${device.ports.length} 端口 · ${device.rules.length} 规则`,
    });
  }
  if (compositionKind(baseline) !== compositionKind(device) || baseParts.length !== currParts.length) {
    diffs.push({
      field: "结构与槽位",
      before: `${compositionKind(baseline)} (${baseParts.length} 槽位)`,
      after: `${compositionKind(device)} (${currParts.length} 槽位)`,
    });
  }
  const baseRatings = baseline.composition?.ratings ?? {};
  const currRatings = device.composition?.ratings ?? {};
  const ratingKeys = new Set([...Object.keys(baseRatings), ...Object.keys(currRatings)]);
  for (const key of ratingKeys) {
    const b = baseRatings[key], c = currRatings[key];
    if (!b && c) diffs.push({ field: `额定值 · ${c.label}`, before: "无", after: `${c.value} ${c.unit}` });
    else if (b && !c) diffs.push({ field: `额定值 · ${b.label}`, before: `${b.value} ${b.unit}`, after: "已移除" });
    else if (b && c && (b.value !== c.value || b.unit !== c.unit)) {
      diffs.push({ field: `额定值 · ${c.label}`, before: `${b.value} ${b.unit}`, after: `${c.value} ${c.unit}` });
    }
  }
  const baseSlotMap = new Map(baseParts.map(p => [p.id, p]));
  for (const slot of currParts) {
    const prev = baseSlotMap.get(slot.id);
    if (!prev) {
      diffs.push({ field: `子件槽位 ${slot.label}`, before: "无", after: `新增 ×${slot.quantity}` });
    } else if (prev.packageKey !== slot.packageKey || prev.quantity !== slot.quantity) {
      diffs.push({
        field: `子件槽位 ${slot.label}`,
        before: `${prev.packageKey.split("::").at(-1) ?? prev.packageKey} ×${prev.quantity}`,
        after: `${slot.packageKey.split("::").at(-1) ?? slot.packageKey} ×${slot.quantity}`,
      });
    }
  }
  if ((baseline.modelBindings?.length ?? 0) !== (device.modelBindings?.length ?? 0)) {
    diffs.push({
      field: "绑定模型数",
      before: `${baseline.modelBindings?.length ?? 0} 个`,
      after: `${device.modelBindings?.length ?? 0} 个`,
    });
  }

  return (
    <section aria-label="同型号修订对比" className="rounded-lg border border-sky-500/30 bg-sky-500/[0.05] p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-medium text-foreground">
          <GitCompareArrows size={14} className="text-sky-300" />
          同型号修订对比
        </h3>
        {peers.length > 1 ? (
          <select
            aria-label="选择对比的历史修订"
            value={packageKey(baseline)}
            onChange={e => setPeerKey(e.target.value)}
            className="h-7 rounded border border-input bg-background px-2 text-xs"
          >
            {peers.map(p => <option key={packageKey(p)} value={packageKey(p)}>对比修订 {p.revision}</option>)}
          </select>
        ) : (
          <span className="mono text-[11px] text-muted-foreground">基准修订：{baseline.revision} → 当前：{device.revision}</span>
        )}
      </div>
      {diffs.length > 0 ? (
        <dl className="mt-2 divide-y divide-border/60">
          {diffs.slice(0, 8).map(d => (
            <div key={d.field} className="flex flex-wrap items-baseline justify-between gap-2 py-1">
              <dt className="text-muted-foreground">{d.field}</dt>
              <dd className="mono text-[11px]">
                <span className="text-muted-foreground line-through">{d.before}</span>
                <span className="mx-1.5 text-muted-foreground">→</span>
                <span className="text-primary">{d.after}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-1.5 text-muted-foreground">与修订 {baseline.revision} 的端口、槽位及额定值一致（仅修订号或资料说明不同）。</p>
      )}
    </section>
  );
}

function ModelBindingsSection({ device, workspace, installed, onApply }: {
  device: DevicePackage;
  workspace: TwinWorkspace;
  installed: boolean;
  onApply?: ApplyDeviceRevision;
}) {
  const report = capabilitiesForDevice(device, workspace.packages);
  const bindings = report.capabilities;
  const parameterEntries = Object.entries(device.parameters ?? {});

  function chooseCandidate(sourceKey: string, candidateIndex: number) {
    if (!onApply) return;
    let suffix = 1;
    let nextRevision = `${device.revision}-r${suffix}`;
    while (workspace.packages.some((p) => p.manufacturer === device.manufacturer && p.model === device.model && p.revision === nextRevision)) {
      suffix += 1;
      nextRevision = `${device.revision}-r${suffix}`;
    }
    const updated = resolveParameterChoice(device, sourceKey, candidateIndex, nextRevision);
    onApply(installPackage(workspace, updated), packageKey(updated));
  }

  return (
    <section aria-label="参数来源与模型绑定" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Cpu size={14} className="text-primary" />参数来源与模型绑定</h3>
        {report.geometryAvailable && <span className="status-pill border-emerald-500/35 bg-emerald-500/10 text-emerald-300">几何安装点已就绪</span>}
      </div>
      {bindings.map((cap) => {
        const readiness = evaluateBindingReadiness(device, cap.bindingId, { workspacePackages: workspace.packages });
        const badge = readinessLabels[cap.status];
        const resolvedRows = Object.values(readiness.resolved);
        return (
          <div key={cap.bindingId} className="surface-inset space-y-2.5 p-3 text-xs">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <p className="font-medium">{cap.modelLabel}</p>
                <p className="mono break-all text-[11px] text-muted-foreground">{cap.modelRef.id} @ {cap.modelRef.version}</p>
              </div>
              <span className={`status-pill ${badge.className}`}>{badge.label}</span>
            </div>
            {readiness.model && <p className="text-muted-foreground">{readiness.model.simPurpose.summary}</p>}
            {resolvedRows.length > 0 && (
              <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-x-3 gap-y-2 sm:grid-cols-[auto_minmax(0,1fr)] [&_dt]:break-all">
                {resolvedRows.map((item) => (
                  <div key={item.key} className="contents">
                    <dt className="text-muted-foreground">{item.key}</dt>
                    <dd className="mono break-words">
                      {String(item.value)} {item.unit !== "1" ? item.unit : ""}
                      {item.sourceUnit && item.sourceUnit !== item.unit && (
                        <span className="ml-1.5 font-sans text-muted-foreground">（原值 {String(item.sourceValue)} {item.sourceUnit}）</span>
                      )}
                      {item.condition && <span className="ml-1.5 font-sans text-muted-foreground">· {item.condition}</span>}
                      {item.locator && <span className="ml-1.5 font-sans text-muted-foreground">· {item.locator}</span>}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {readiness.pendingParameters.map((pending) => (
              <div key={pending.key} className="space-y-1.5 rounded border border-amber-500/30 bg-amber-500/5 p-2.5">
                <p className="font-medium text-amber-300">待确认 · {pending.label}（{pending.key}）</p>
                <p className="text-muted-foreground">{pending.reason}</p>
                {pending.candidates.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {pending.candidates.map((candidate, index) => (
                      installed && onApply ? (
                        <Button key={candidate.option} type="button" size="sm" variant="outline" onClick={() => chooseCandidate(pending.sourceKey, index)}>
                          采用：{candidate.option}（{String(candidate.value)}{candidate.unit ? ` ${candidate.unit}` : ""}）
                        </Button>
                      ) : (
                        <span key={candidate.option} className="rounded border px-2 py-0.5 text-[11px]">
                          {candidate.option}：{String(candidate.value)}{candidate.unit ? ` ${candidate.unit}` : ""}
                          {candidate.convertedValue !== undefined ? ` → ${candidate.convertedValue} ${pending.modelUnit}` : ""}
                        </span>
                      )
                    ))}
                  </div>
                )}
              </div>
            ))}
            {readiness.missingParameters.map((missing) => (
              <p key={missing.key} className="break-words text-destructive">缺项（影响 {missing.affectedTier}）：{missing.reason}</p>
            ))}
          </div>
        );
      })}
      {bindings.length === 0 && parameterEntries.length > 0 && (
        <dl className="surface-inset grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 p-3 text-xs">
          {parameterEntries.map(([key, entry]) => (
            <div key={key} className="contents">
              <dt className="text-muted-foreground">{entry.label ?? key}</dt>
              <dd className="mono break-words">
                {entry.status === "pending" ? `待确认：${entry.reason}` : `${String(entry.value)}${entry.unit ? ` ${entry.unit}` : ""}`}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

export default function TwinPackagePreview({ device, workspace, installed, error, onClose, onInstall, onAssemble, onApplyDeviceRevision }: {
  device: DevicePackage;
  workspace: TwinWorkspace;
  installed: boolean;
  error: string;
  onClose: () => void;
  onInstall: () => void;
  onAssemble: (mode?: "factory" | "motor") => void;
  onApplyDeviceRevision?: ApplyDeviceRevision;
}) {
  const isFeed = Boolean(device.feed || hasFeedRole(device, "screw") || hasFeedRole(device, "table"));
  const isServo = Boolean(device.servo || hasServoRole(device, "drive") || hasServoRole(device, "motor"));
  const canAssemble = Boolean(isFeed || device.mechanics || isServo || device.ports.length);
  const [structure, setStructure] = useState(!canAssemble && !device.factory && !device.motorPhysics && !device.modelBindings?.length);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState<"id" | "summary" | null>(null);
  const preview = useMemo(() => installed ? workspace : previewDevicePackages(workspace, [device]), [installed, workspace, device]);
  const kind = compositionKind(device);
  const pkgId = packageKey(device);
  const [failedExport, setFailedExport] = useState<{ device: DevicePackage; workspace: TwinWorkspace; message: string } | null>(null);
  const exportError = failedExport?.device === device && failedExport.workspace === workspace ? failedExport.message : "";
  const ports = new Map(device.ports.map((port) => [port.id, port]));

  const peerRevisions = useMemo(
    () => workspace.packages.filter(
      p => p.manufacturer === device.manufacturer && p.model === device.model && p.revision !== device.revision,
    ),
    [workspace.packages, device.manufacturer, device.model, device.revision],
  );

  const capabilityTags = [
    device.factory && "工厂设备",
    device.motorPhysics && motorRoleNames[device.motorPhysics.kind],
    device.mechanics && (device.mechanics.kind === "part" ? "机械部件" : "可复用机械装配"),
    (device.servo ? (device.servo.kind === "drive" ? "伺服驱动器" : "伺服电机")
      : hasServoRole(device, "drive") ? "伺服驱动器" : hasServoRole(device, "motor") ? "伺服电机" : false),
    (device.feed ? (device.feed.kind === "lead-screw" ? "丝杠" : "移动工作台")
      : hasFeedRole(device, "screw") ? "丝杠" : hasFeedRole(device, "table") ? "移动工作台" : false),
    device.composition && (kind === "leaf" ? "最小件" : "结构总成"),
    device.ports.length > 0 && (device.ports.length + " 个端口 · " + device.rules.length + " 条行为规则"),
  ].filter(Boolean) as string[];

  async function copyQuick(target: "id" | "summary") {
    try {
      const text = target === "id" ? pkgId : collectCoreSummaryText(device);
      if (!navigator.clipboard) throw new Error("当前浏览器不支持剪贴板写入。");
      await navigator.clipboard.writeText(text);
      setCopied(target);
      window.setTimeout(() => setCopied(prev => (prev === target ? null : prev)), 1800);
    } catch (cause) {
      setFailedExport({ device, workspace, message: cause instanceof Error ? cause.message : "复制失败。" });
    }
  }

  function exportPackage(format: "single" | "library" | "mechanical") {
    const filename = device.model + "-" + device.revision;
    try {
      if (format === "mechanical") {
        downloadJson(bundleMechanicalDevice(preview, device), filename + ".mechanical-bundle.json");
      } else if (format === "library") {
        downloadJson(exportDeviceLibrary(preview.packages, pkgId), filename + ".device-library.json");
      } else {
        downloadJson(device, filename + ".device.json");
      }
      setFailedExport(null);
    } catch (cause) {
      setFailedExport({ device, workspace, message: "导出失败。" + (cause instanceof Error ? cause.message : "请核对设备及其依赖。") });
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className={`max-h-[92dvh] min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-xl p-0 ${structure ? "sm:max-w-5xl" : "sm:max-w-[780px]"}`}>
        <DialogHeader className="space-y-2 border-b bg-card px-4 py-4 pr-12 text-left sm:px-6 sm:pr-12">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
            <span className={`status-pill ${installed ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300" : "border-primary/40 bg-primary/10 text-primary"}`}>
              <Box size={13} />{installed ? "已安装设备" : "安装前核对"}
            </span>
            <span className="mono break-all text-[11px] text-muted-foreground">v{device.revision}</span>
          </div>
          <DialogTitle className="break-words text-xl leading-tight">{device.model}</DialogTitle>
          <DialogDescription className="break-words text-xs leading-5">
            {device.manufacturer} · 设备包版本 {device.revision}{capabilityTags.length ? ` · ${capabilityTags.join(" · ")}` : ""}
          </DialogDescription>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            {capabilityTags.map(tag => (
              <span key={tag} className="rounded border border-border/80 bg-background/60 px-2 py-0.5 text-[11px] text-foreground/85">{tag}</span>
            ))}
          </div>
        </DialogHeader>
        <div className="thin-scrollbar min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label="设备详情视图" className="flex flex-wrap gap-1 rounded-lg border bg-card/70 p-0.5 [&_button[aria-pressed=true]]:bg-primary/10 [&_button[aria-pressed=true]]:text-primary">
              <Button size="sm" variant={!structure ? "secondary" : "ghost"} aria-pressed={!structure} disabled={editing} onClick={() => setStructure(false)}>设备资料</Button>
              <Button size="sm" variant={structure ? "secondary" : "ghost"} aria-pressed={structure} onClick={() => setStructure(true)}><Layers className="size-3.5" />部件结构</Button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void copyQuick("id")}>
                {copied === "id" ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                {copied === "id" ? "已复制 ID" : "复制设备包 ID"}
              </Button>
              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => void copyQuick("summary")}>
                {copied === "summary" ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
                {copied === "summary" ? "已复制参数" : "复制核心参数"}
              </Button>
            </div>
          </div>

          {structure ? <PackageStructure device={device} workspace={preview} onApply={installed ? onApplyDeviceRevision : undefined} onEditingChange={setEditing} /> : <>
            <div className="surface-inset flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
              <span className="text-muted-foreground">设备包唯一标识</span>
              <code className="mono break-all text-foreground">{pkgId}</code>
            </div>

            {peerRevisions.length > 0 && <RevisionComparisonCard device={device} peers={peerRevisions} />}

            {(device.parameters || device.modelBindings?.length) && (
              <ModelBindingsSection device={device} workspace={preview} installed={installed} onApply={onApplyDeviceRevision} />
            )}

            {device.factory && <section aria-label="工厂设备模型" className="surface-inset p-3.5"><FactoryRatings device={device} packages={preview.packages} /></section>}
            {device.calibration && <p className="surface-inset p-3 text-xs">
              已记录的两组标定值为 {device.calibration.inputPoints[0]} → {device.calibration.outputPoints[0]} 和 {device.calibration.inputPoints[1]} → {device.calibration.outputPoints[1]}，范围外按同一条直线外推。
            </p>}
            {device.mechanics && <section className="surface-inset p-3.5"><MechanicalDetails mechanics={device.mechanics} /></section>}
            {device.motorPhysics && <section aria-label="电机部件参数" className="surface-inset p-3.5"><MotorRatings device={device} /></section>}
            {!!device.axisPorts?.length && <details className="rounded-md border bg-background/40 p-3 text-xs">
              <summary className="cursor-pointer font-medium">电机安装位与轴工况（{device.axisPorts.length}）</summary>
              {device.axisPorts.map(port => <div key={port.id} className="mt-2 space-y-1 break-words border-t pt-2 first:border-t-0 first:pt-0">
                <p>{port.name} · {port.fit} · <span className="mono">{[...port.path, port.motorSlot].join(" / ")}</span></p>
                <p className="text-muted-foreground">{port.leadMmPerRev} mm/rev · {port.tableMassKg} kg · {port.driveVoltageLimitV} V · {port.driveCurrentLimitA} A</p>
                <p className="text-muted-foreground">{port.source}</p>
              </div>)}
            </details>}
            {device.feed && <section aria-label="进给部件参数" className="surface-inset space-y-2.5 p-3.5">
              <h3 className="flex items-center gap-1.5 text-sm font-medium"><Sliders size={14} className="text-primary" />进给部件参数</h3>
              <FeedRatings feed={device.feed} />
            </section>}
            {device.servo && <section aria-label="伺服参数" className="surface-inset space-y-2.5 p-3.5">
              <h3 className="flex items-center gap-1.5 text-sm font-medium"><Sliders size={14} className="text-primary" />型号参数</h3>
              <ServoRatings servo={device.servo} />
            </section>}
            {device.ports.length > 0 && <><section aria-label="仿真行为" className="space-y-2">
              <h3 className="text-sm font-medium">仿真行为与端口（{device.ports.length} 端口 · {device.rules.length} 规则）</h3>
              <div className="max-h-48 overflow-auto rounded-md border thin-scrollbar">
                <table className="data-table table-fixed [&_td]:break-words max-sm:[&_td]:px-2 max-sm:[&_th]:px-2">
                  <thead className="sticky top-0 bg-card"><tr><th>信号路径</th><th>转换规则</th></tr></thead>
                  <tbody>{device.rules.map((rule) => (
                    <tr key={rule.output}>
                      <td className="break-words text-xs">{ports.get(rule.input)?.label} → {ports.get(rule.output)?.label}</td>
                      <td className="text-xs leading-5">{describeRule(rule, ports.get(rule.input)?.unit)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              {device.rules.some((rule) => rule.op === "digitalInput") && <p className="text-xs leading-5 text-muted-foreground">仿真中，输入连续越过阈值达到滤波时间才翻转。两阈值之间及边界保持已确认的输出，取消尚未完成的计时。</p>}
            </section>
            <details className="rounded-md border px-3 py-2.5 text-xs">
              <summary className="cursor-pointer font-medium">查看全部端口（{device.ports.length}）</summary>
              <ul className="mt-3 grid max-h-40 gap-2 overflow-auto sm:grid-cols-2">{device.ports.map((port) => (
                <li key={port.id} className="break-words">{port.label} <span className="text-muted-foreground">· {port.direction === "input" ? "输入" : "输出"} · {port.type === "number" ? "数值" : "布尔"}{port.unit ? ` · ${port.unit}` : ""} · {port.id}</span></li>
              ))}</ul>
            </details></>}

            <DeviceSourceEvidence source={device.source} />
          </>}
        </div>
        <fieldset aria-label="设备操作" disabled={editing} className="flex min-w-0 flex-wrap justify-end gap-2 border-t bg-card px-3 py-3 max-sm:[&_button]:grow max-sm:[&_button]:px-2 max-sm:[&_button]:text-xs sm:px-6 sm:py-4">
          {(error || exportError) && <p role="alert" className="max-h-24 w-full overflow-auto whitespace-pre-line break-words text-sm text-destructive">{[error, exportError].filter(Boolean).join("\n")}</p>}
          <Button variant="outline" onClick={() => exportPackage("single")}><Download />导出设备包</Button>
          {kind === "assembly" && <Button variant="outline" onClick={() => exportPackage("library")}><Download />导出含子件设备库</Button>}
          {device.mechanics?.kind === "assembly" && <Button variant="outline" onClick={() => exportPackage("mechanical")}><Download />导出含依赖机械包</Button>}
          {installed && device.factory && <Button onClick={() => onAssemble("factory")}><Plus />用于工厂装配</Button>}
          {installed && device.motorPhysics && <Button onClick={() => onAssemble("motor")}><Plus />
            {device.motorPhysics.kind === "motor" ? "安装到机床轴" : "用于组装电机"}</Button>}
          {installed && canAssemble && <Button onClick={() => onAssemble()}><Plus />
            {isFeed ? "用于直线轴装配" : device.mechanics ? "用于机械装配" : isServo ? "用于伺服仿真" : "添加到仿真装配"}</Button>}
          {!installed && <Button onClick={onInstall}><PackageCheck />确认安装</Button>}
        </fieldset>
      </DialogContent>
    </Dialog>
  );
}
