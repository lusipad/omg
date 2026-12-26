import { useEffect, useRef, useState } from "react";
import { Activity, ArrowRight, Cable, CircleDot, Cpu, Link2Off, Plus, RotateCcw, Trash2, Unplug } from "lucide-react";
import { Link } from "react-router";
import { studioHref } from "@contracts/studio-navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { packageKey, type DevicePackage, type SignalPort } from "@contracts/twin-device";
import {
  addInstance,
  advanceSimulation,
  connectPorts,
  disconnectPorts,
  initialSimulation,
  nextInstanceName,
  removeInstance,
  setInput,
  type SignalValue,
  type SimulationState,
  type TwinInstance,
  type TwinWorkspace,
} from "@contracts/twin-simulation";

type WorkspaceProps = { workspace: TwinWorkspace; onChange: (next: TwinWorkspace) => void };
type ApplyChange = (change: () => TwinWorkspace) => TwinWorkspace | undefined;
type WireTargetRequest = { instanceId: string; portId: string; nonce: number };

const selectStyle = "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs";

function signalText(value: SignalValue | undefined) {
  if (value === undefined) return "—";
  return typeof value === "boolean" ? (value ? "ON" : "OFF") : String(value);
}

function isZeroSignal(value: SignalValue | undefined): boolean {
  return value === 0 || value === false;
}

function resetBench(workspace: TwinWorkspace): {
  state: SimulationState | null;
  error: string;
  sampled: TwinInstance[];
  hasStepped: boolean;
} {
  try {
    return { state: initialSimulation(workspace), error: "", sampled: workspace.instances, hasStepped: false };
  } catch (cause) {
    return {
      state: null,
      error: cause instanceof Error ? cause.message : "仿真初始化失败",
      sampled: workspace.instances,
      hasStepped: false,
    };
  }
}

function SignalStateBadge({
  connected,
  hasStepped,
  value,
  unit,
  pendingMs,
}: {
  connected?: boolean;
  hasStepped: boolean;
  value: SignalValue | undefined;
  unit?: string;
  pendingMs?: number;
}) {
  if (connected === false) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-slate-500/40 bg-slate-500/10 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
        <Link2Off className="size-3" />无连接
      </span>
    );
  }
  if (!hasStepped || value === undefined) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-amber-400/35 bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
        尚未采样
      </span>
    );
  }
  if (pendingMs !== undefined) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-sky-400/35 bg-sky-400/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-200">
        滤波计时中 ({pendingMs} ms)
      </span>
    );
  }
  if (isZeroSignal(value)) {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
        <CircleDot className="size-3" />采样值为 {typeof value === "boolean" ? "0 (OFF)" : `0${unit ? " " + unit : ""}`}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
      已采样
    </span>
  );
}

function SignalBench({
  workspace,
  device,
  instance,
  apply,
  onSelect,
  onLocatePort,
}: {
  workspace: TwinWorkspace;
  device: DevicePackage;
  instance: TwinInstance;
  apply: ApplyChange;
  onSelect: (id: string) => void;
  onLocatePort: (instanceId: string, portId: string) => void;
}) {
  const [{ state: simulation, error, sampled, hasStepped }, setResult] = useState(() => resetBench(workspace));
  const [channel, setChannel] = useState("");

  function advance(deltaMs: number) {
    try {
      const state = advanceSimulation(workspace, simulation ?? initialSimulation(workspace), deltaMs);
      setResult({ state, error: "", sampled: workspace.instances, hasStepped: true });
    } catch (cause) {
      setResult({
        state: simulation,
        error: cause instanceof Error ? cause.message : "仿真步进失败",
        sampled,
        hasStepped,
      });
    }
  }

  function changeInput(port: SignalPort, value: SignalValue) {
    apply(() => setInput(workspace, instance.id, port.id, value));
  }

  const incoming = new Map(
    workspace.connections.filter((wire) => wire.to.instanceId === instance.id).map((wire) => [wire.to.portId, wire.from]),
  );
  const ports = new Map(device.ports.map((port) => [port.id, port]));
  const channels = device.rules.filter((rule) => rule.op === "digitalInput");
  const allDigital =
    channels.length === device.rules.length &&
    new Set(channels.map((rule) => rule.input)).size + channels.length === ports.size;
  const rule =
    allDigital &&
    (channels.find((item) => item.output === channel) ??
      channels.find((item) => incoming.has(item.input)) ??
      channels[0]);
  const from = rule && incoming.get(rule.input);
  const source = from ? workspace.instances.find((node) => node.id === from.instanceId) : instance;
  const sourceDevice = source && workspace.packages.find((pkg) => packageKey(pkg) === source.packageKey);
  const sourceRule = from && sourceDevice?.rules.find((item) => item.output === from.portId);
  // Only expose the upstream control here when its setting is exactly the voltage on the wire.
  const direct =
    sourceRule &&
    (sourceRule.op === "copy" || (sourceRule.op === "linear" && sourceRule.gain === 1 && sourceRule.offset === 0));
  const control =
    rule &&
    (from
      ? direct &&
        sourceDevice?.ports.find(
          (port) =>
            port.id === sourceRule.input &&
            port.unit === "V" &&
            !workspace.connections.some((wire) => wire.to.instanceId === source?.id && wire.to.portId === port.id),
        )
      : ports.get(rule.input));
  const changed = sampled !== workspace.instances;
  const output = rule && hasStepped ? simulation?.outputs[instance.id]?.[rule.output] : undefined;
  const pending = rule && hasStepped ? simulation?.pendingMs[instance.id]?.[rule.output] : undefined;
  const hasOtherDevices = workspace.instances.length >= 2;

  return (
    <section className="surface min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:p-5">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 break-words text-base font-semibold">
            <Activity className="size-4 shrink-0 text-primary" />
            {instance.name}
          </h3>
          <p className="mt-1 break-words text-xs text-muted-foreground">
            {device.manufacturer} · {device.model} · {device.revision}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>仿真时间</span>
          <output className="mono text-lg font-semibold text-foreground" aria-label="仿真时间">
            {simulation ? simulation.timeMs + " ms" : "—"}
          </output>
          {!hasStepped ? (
            <span role="status" className="rounded border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 text-[11px] text-amber-200">
              尚未采样 · 请点击步进
            </span>
          ) : changed ? (
            <span role="status" className="rounded border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 text-[11px] text-amber-200">
              输入已变，待步进采样
            </span>
          ) : (
            <span role="status" className="rounded border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300">
              已采样 @ {simulation?.timeMs ?? 0} ms
            </span>
          )}
        </div>
      </header>

      {/* State Legend strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b bg-background/40 px-4 py-2 text-[11px] text-muted-foreground sm:px-5">
        <span className="font-medium text-foreground">信号状态口径：</span>
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rounded-full bg-slate-400" />无连接（未接上游线）
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rounded-full bg-amber-300" />尚未采样（未步进或输入变更）
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rounded-full bg-emerald-300" />采样值为 0 / 非零（单步实算结果）
        </span>
      </div>

      {error && (
        <p className="px-4 pt-3 text-xs text-destructive" role="alert">
          {error}。可调整输入后重新步进。
        </p>
      )}

      {rule && source && (
        <div className="engineering-grid grid min-w-0 grid-cols-2 items-center gap-3 border-b p-4 text-xs sm:p-6 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.25fr)_auto_minmax(0,1fr)]">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="break-words text-muted-foreground">{ports.get(rule.input)?.label}</span>
              {!from && (
                <span className="inline-flex items-center gap-1 rounded border border-slate-500/40 bg-slate-500/10 px-1.5 py-0.5 text-[10px] text-slate-300">
                  <Link2Off className="size-3" />无连接
                </span>
              )}
            </div>
            {control ? (
              <label className="flex max-w-44 items-center gap-2 text-base">
                <Input
                  key={JSON.stringify([source.id, control.id])}
                  className="mono h-11 min-w-0 bg-card text-xl font-semibold md:text-xl"
                  type="number"
                  step="any"
                  defaultValue={Number(source.inputs[control.id] ?? 0)}
                  aria-label={`输入 ${control.label}（V）`}
                  onChange={(event) => {
                    const num = event.currentTarget.valueAsNumber;
                    if (Number.isFinite(num)) apply(() => setInput(workspace, source.id, control.id, num));
                  }}
                  onBlur={(event) => {
                    event.currentTarget.value = String(source.inputs[control.id] ?? 0);
                  }}
                />{" "}
                V
              </label>
            ) : (
              <p className="mono text-2xl font-semibold">
                {from && hasStepped ? `${signalText(simulation?.outputs[from.instanceId]?.[from.portId])} V` : "—"}
              </p>
            )}
            {from ? (
              <button
                type="button"
                className="flex max-w-full items-center gap-1 text-left text-primary hover:underline"
                onClick={() => onSelect(source.id)}
              >
                <Cable className="size-3.5 shrink-0" />
                <span className="break-all">
                  连线来自 {source.name} · {from.portId}
                </span>
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">手动输入 · {rule.input}</span>
                {hasOtherDevices && (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-primary underline underline-offset-2"
                    onClick={() => onLocatePort(instance.id, rule.input)}
                  >
                    <Cable className="size-3" />定位到该端口接线
                  </button>
                )}
              </div>
            )}
          </div>
          <ArrowRight className="hidden size-5 text-primary md:block" />
          <div className="col-span-2 row-start-2 min-w-0 space-y-2 md:col-auto md:row-auto">
            <div className="flex flex-wrap justify-between gap-1">
              <span>输入滤波</span>
              <span className="mono text-primary">
                {pending !== undefined ? pending + " / " : ""}
                {rule.filterMs} ms
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded bg-muted" aria-hidden="true">
              <div className="h-full bg-primary" style={{ width: `${pending !== undefined && rule.filterMs ? (pending / rule.filterMs) * 100 : 0}%` }} />
            </div>
            <p className="text-muted-foreground">
              接通 &gt; {rule.onAbove} V · 关断 &lt; {rule.offBelow} V
            </p>
          </div>
          <ArrowRight className="hidden size-5 text-primary md:block" />
          <div className="min-w-0 space-y-2 text-right md:pl-2 md:text-left">
            <p className="break-words text-muted-foreground">
              {ports.get(rule.output)?.label} · {hasStepped ? `采样 @ ${simulation?.timeMs ?? 0} ms` : "待首次步进"}
            </p>
            <output
              aria-label={`输出 ${ports.get(rule.output)?.label}`}
              className={`mono flex h-11 items-center justify-end gap-2 text-3xl font-semibold md:justify-start ${
                !hasStepped ? "text-amber-200/80" : output ? "text-emerald-300" : "text-foreground"
              }`}
            >
              <i
                className={`size-3 rounded-full ${
                  !hasStepped
                    ? "border border-dashed border-amber-300"
                    : output
                      ? "bg-current shadow-[0_0_16px_currentColor]"
                      : "border border-emerald-400/70"
                }`}
              />
              {!hasStepped ? "尚未采样" : output === false ? "0 (OFF)" : signalText(output)}
            </output>
            <div className="flex justify-end md:justify-start">
              <SignalStateBadge hasStepped={hasStepped} value={output} pendingMs={pending} />
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b p-3 sm:px-5">
        <Button size="sm" className="h-9" onClick={() => advance(10)}>
          步进 10 ms
        </Button>
        <Button variant="outline" size="sm" className="h-9" onClick={() => advance(1)}>
          步进 1 ms
        </Button>
        <Button
          size="sm"
          className="h-9 px-2 max-[380px]:[&_svg]:hidden"
          variant="ghost"
          onClick={() => setResult(resetBench(workspace))}
        >
          <RotateCcw />复位
        </Button>
        {rule && (
          <span className="text-xs text-muted-foreground sm:ml-auto">
            {!hasStepped ? "点击「步进」获取首个采样值" : changed ? "输入已改，步进后更新采样读数" : "选中通道查看输入、接线与采样状态"}
          </span>
        )}
      </div>

      {rule ? (
        <div className="thin-scrollbar grid max-h-72 grid-cols-4 gap-2 overflow-y-auto p-3 sm:grid-cols-8 sm:p-5">
          {channels.map((item) => {
            const value = hasStepped ? simulation?.outputs[instance.id]?.[item.output] : undefined;
            const label = ports.get(item.output)?.label;
            const wired = incoming.has(item.input);
            const displayState = !hasStepped ? "待采" : value === false ? "0" : signalText(value);
            return (
              <button
                key={item.output}
                type="button"
                aria-pressed={rule === item}
                aria-label={`查看 ${label}，${!hasStepped ? "尚未采样" : value === false ? "采样值为 0" : signalText(value)}${wired ? "，连线驱动" : "，无连接"}`}
                className="min-w-0 rounded-lg border bg-background/60 px-1 py-2 text-xs hover:border-primary/50 aria-pressed:border-primary aria-pressed:bg-primary/10"
                onClick={() => setChannel(item.output)}
              >
                <span className="block truncate font-medium" title={label}>
                  {label}
                </span>
                <span
                  className={`mono mt-1 flex items-center justify-center gap-1 text-[11px] ${
                    !hasStepped ? "text-amber-200/80" : value ? "text-emerald-300" : "text-muted-foreground"
                  }`}
                >
                  {wired ? <Cable className="size-3 text-primary" /> : <Link2Off className="size-3 text-slate-400" />}
                  {displayState}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="p-4">
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <h4 className="mb-2 text-xs font-medium">输入激励与接线状态</h4>
              <div className="surface-inset thin-scrollbar max-h-72 divide-y overflow-y-auto">
                {device.ports
                  .filter((port) => port.direction === "input")
                  .map((port) => {
                    const wireFrom = incoming.get(port.id);
                    const value = instance.inputs[port.id] ?? (port.type === "boolean" ? false : 0);
                    const wiredVal = wireFrom && hasStepped ? simulation?.outputs[wireFrom.instanceId]?.[wireFrom.portId] : undefined;
                    return (
                      <div key={JSON.stringify([instance.id, port.id])} className="flex min-h-12 flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <div className="min-w-0 break-words text-xs">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{port.label}</span>
                            {!wireFrom && (
                              <span className="inline-flex items-center gap-0.5 rounded border border-slate-500/40 bg-slate-500/10 px-1 py-0.5 text-[10px] text-slate-300">
                                无连接
                              </span>
                            )}
                          </div>
                          <div className="mono mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                            <span>
                              {port.id}
                              {port.unit && ` · ${port.unit}`}
                            </span>
                            {!wireFrom && hasOtherDevices && (
                              <button
                                type="button"
                                className="inline-flex items-center gap-0.5 font-sans text-primary hover:underline"
                                onClick={() => onLocatePort(instance.id, port.id)}
                              >
                                <Cable className="size-2.5" />去接线
                              </button>
                            )}
                          </div>
                        </div>
                        {wireFrom ? (
                          <div className="text-right">
                            <div className="mono text-xs">
                              {hasStepped ? `${signalText(wiredVal)}${port.unit && typeof wiredVal === "number" ? " " + port.unit : ""}` : "尚未采样"}
                            </div>
                            <span className="text-[10px] text-primary">连线驱动</span>
                          </div>
                        ) : port.type === "boolean" ? (
                          <Button
                            size="sm"
                            variant={value ? "default" : "outline"}
                            aria-label={`输入 ${port.label}`}
                            aria-pressed={Boolean(value)}
                            onClick={() => changeInput(port, !value)}
                          >
                            {signalText(value)}
                          </Button>
                        ) : (
                          <Input
                            className="mono h-8 w-20 shrink-0 text-right text-xs"
                            type="number"
                            step="any"
                            defaultValue={Number(value)}
                            aria-label={`输入 ${port.label}${port.unit ? `（${port.unit}）` : ""}`}
                            onChange={(event) => {
                              const num = event.currentTarget.valueAsNumber;
                              if (Number.isFinite(num)) changeInput(port, num);
                            }}
                            onBlur={(event) => {
                              event.currentTarget.value = String(value);
                            }}
                          />
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>

            <div className="min-w-0">
              <h4 className="mb-2 text-xs font-medium">输出采样读数</h4>
              <div className="surface-inset thin-scrollbar max-h-72 divide-y overflow-y-auto">
                {device.ports
                  .filter((port) => port.direction === "output")
                  .map((port) => {
                    const value = hasStepped ? simulation?.outputs[instance.id]?.[port.id] : undefined;
                    return (
                      <div key={port.id} className="flex min-h-12 flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <div className="min-w-0 break-words text-xs">
                          {port.label}
                          <div className="mono text-[10px] text-muted-foreground">
                            {port.id}
                            {port.unit && ` · ${port.unit}`}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1">
                          <output aria-label={`输出 ${port.label}`} className="mono flex items-center gap-1.5 break-all text-xs">
                            {hasStepped && typeof value === "boolean" && (
                              <span
                                aria-hidden="true"
                                className={`h-2 w-2 shrink-0 rounded-full ${value ? "bg-primary" : "border border-emerald-400/70"}`}
                              />
                            )}
                            {!hasStepped
                              ? "—"
                              : typeof value === "number"
                                ? `${value}${port.unit ? " " + port.unit : ""}`
                                : signalText(value)}
                          </output>
                          <SignalStateBadge hasStepped={hasStepped} value={value} unit={port.unit} />
                        </div>
                      </div>
                    );
                  })}
                {!device.ports.some((port) => port.direction === "output") && (
                  <p className="p-3 text-xs text-muted-foreground">此设备没有输出端口。</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function Connections({
  workspace,
  packages,
  apply,
  wireRequest,
}: {
  workspace: TwinWorkspace;
  packages: Map<string, DevicePackage>;
  apply: ApplyChange;
  wireRequest?: WireTargetRequest | null;
}) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const toPortSelectRef = useRef<HTMLSelectElement | null>(null);
  const [fromNode, setFromNode] = useState("");
  const [fromPort, setFromPort] = useState("");
  const [toNode, setToNode] = useState("");
  const [toPort, setToPort] = useState("");
  const [highlightPort, setHighlightPort] = useState<string>("");

  const occupied = new Set(workspace.connections.map(({ to }) => JSON.stringify([to.instanceId, to.portId])));
  const nodes = workspace.instances.map((instance) => {
    const ports = packages.get(instance.packageKey)?.ports ?? [];
    return {
      ...instance,
      ports,
      outputs: ports.filter((port) => port.direction === "output"),
      freeInputs: ports.filter((port) => port.direction === "input" && !occupied.has(JSON.stringify([instance.id, port.id]))),
    };
  });

  // Jump directly to target port when user clicks "定位到该端口接线"
  useEffect(() => {
    if (!wireRequest) return;
    const targetNode = nodes.find((n) => n.id === wireRequest.instanceId);
    const targetPort = targetNode?.ports.find((p) => p.id === wireRequest.portId);
    if (targetNode && targetPort) {
      // Find first compatible source node + output port
      const compatSource = nodes.find(
        (n) => n.id !== targetNode.id && n.outputs.some((out) => out.type === targetPort.type && out.unit === targetPort.unit),
      );
      const compatOut = compatSource?.outputs.find((out) => out.type === targetPort.type && out.unit === targetPort.unit);
      if (compatSource && compatOut) {
        setFromNode(compatSource.id);
        setFromPort(compatOut.id);
      }
      setToNode(targetNode.id);
      setToPort(targetPort.id);
      setHighlightPort(`${targetNode.name} / ${targetPort.label} (${targetPort.id})`);
    }
    sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    toPortSelectRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wireRequest]);

  const sources = nodes.filter((node) => node.outputs.length);
  const source =
    sources.find((node) => node.id === fromNode) ??
    sources.find((node) => node.id === workspace.connections[0]?.from.instanceId) ??
    sources[0];
  const output = source?.outputs.find((port) => port.id === fromPort) ?? source?.outputs[0];
  const targets = nodes
    .filter((node) => node.id !== source?.id)
    .map((node) => ({
      ...node,
      inputs: node.freeInputs.filter((port) => port.type === output?.type && port.unit === output?.unit),
    }))
    .filter((node) => node.inputs.length);
  const target = targets.find((node) => node.id === toNode) ?? targets[0];
  const input = target?.inputs.find((port) => port.id === toPort) ?? target?.inputs[0];

  function endpointLabel(instanceId: string, portId: string) {
    const node = nodes.find((item) => item.id === instanceId);
    const port = node?.ports.find((item) => item.id === portId);
    return `${node?.name} / ${port?.label} (${portId})`;
  }

  return (
    <section ref={sectionRef} className={`surface p-4 transition-colors ${highlightPort ? "border-primary/60" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Cable className="h-4 w-4 text-primary" />信号接线
        </h3>
        {highlightPort && (
          <span className="rounded border border-primary/40 bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
            已定位待接端口：{highlightPort}
          </span>
        )}
      </div>
      {workspace.instances.length < 2 ? (
        <p className="mt-3 text-xs text-muted-foreground">添加两个设备实例后，可以连接一个输出和另一个实例的输入。</p>
      ) : (
        <form
          className="mt-3 grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
          onSubmit={(event) => {
            event.preventDefault();
            if (source && output && target && input) {
              apply(() =>
                connectPorts(workspace, {
                  from: { instanceId: source.id, portId: output.id },
                  to: { instanceId: target.id, portId: input.id },
                }),
              );
              setHighlightPort("");
            }
          }}
        >
          <label className="block min-w-0">
            <span className="field-label">输出实例</span>
            <select
              className={selectStyle}
              value={source?.id ?? ""}
              disabled={!source}
              onChange={(event) => {
                setFromNode(event.target.value);
                setFromPort("");
              }}
            >
              {!source && <option value="">没有带输出的设备</option>}
              {sources.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="field-label">输出端口</span>
            <select className={selectStyle} value={output?.id ?? ""} disabled={!output} onChange={(event) => setFromPort(event.target.value)}>
              {source?.outputs.map((port) => (
                <option key={port.id} value={port.id}>
                  {port.label} ({port.id})
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="field-label">目标实例</span>
            <select
              className={selectStyle}
              value={target?.id ?? ""}
              disabled={!target}
              onChange={(event) => {
                setToNode(event.target.value);
                setToPort("");
              }}
            >
              {!target && <option value="">没有兼容的空闲输入</option>}
              {targets.map((node) => (
                <option key={node.id} value={node.id}>
                  {node.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0">
            <span className="field-label">目标输入端口</span>
            <select
              ref={toPortSelectRef}
              className={selectStyle}
              value={input?.id ?? ""}
              disabled={!input}
              onChange={(event) => setToPort(event.target.value)}
            >
              {!input && <option value="">按类型与单位匹配</option>}
              {target?.inputs.map((port) => (
                <option key={port.id} value={port.id}>
                  {port.label} ({port.id})
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline" disabled={!target}>
            <Cable />连接
          </Button>
        </form>
      )}
      {workspace.connections.length > 0 && (
        <ul className="mt-4 divide-y border-t">
          {workspace.connections.map((wire) => {
            const from = endpointLabel(wire.from.instanceId, wire.from.portId);
            const to = endpointLabel(wire.to.instanceId, wire.to.portId);
            return (
              <li key={JSON.stringify(wire.to)} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 break-words text-xs">
                  {from} <span className="text-primary">→</span> {to}
                </span>
                <Button size="sm" variant="ghost" aria-label={`断开 ${from} 到 ${to}`} onClick={() => apply(() => disconnectPorts(workspace, wire))}>
                  <Unplug />断开
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function TwinSimulation({ workspace, onChange }: WorkspaceProps) {
  const count = workspace.instances.length;
  const [selection, setSelection] = useState({ count, id: "" });
  const [choice, setChoice] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [wireRequest, setWireRequest] = useState<WireTargetRequest | null>(null);
  const signalPackages = workspace.packages.filter((device) => !device.servo && device.ports.length > 0);
  const packages = new Map(signalPackages.map((device) => [packageKey(device), device]));
  const device = packages.get(choice) ?? signalPackages[0];
  const selected =
    (count > selection.count ? workspace.instances[count - 1] : workspace.instances.find((instance) => instance.id === selection.id)) ??
    workspace.instances[0];
  if (count !== selection.count) setSelection({ count, id: selected?.id ?? "" });
  const selectedDevice = selected && packages.get(selected.packageKey);
  // Manual stimulus changes preserve filter history. A different wiring graph starts at t=0.
  const topologyKey = JSON.stringify([workspace.instances.map(({ id, packageKey: key }) => [id, key]), workspace.connections]);

  const apply: ApplyChange = (change) => {
    try {
      const next = change();
      onChange(next);
      setError("");
      return next;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "场景更新失败");
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-md border border-destructive/40 px-3 py-2 text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="grid min-w-0 gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="surface min-w-0 self-start p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Cpu className="h-4 w-4 text-primary" />场景设备
          </h3>
          {workspace.instances.length > 0 && (
            <ul className="thin-scrollbar mt-3 max-h-56 space-y-1 overflow-y-auto">
              {workspace.instances.map((instance) => (
                <li key={instance.id} className="flex gap-1">
                  <button
                    type="button"
                    className="tree-item min-w-0 flex-1"
                    data-active={selected?.id === instance.id}
                    aria-pressed={selected?.id === instance.id}
                    onClick={() => setSelection({ count, id: instance.id })}
                  >
                    <span className="truncate text-xs" title={instance.name}>
                      {instance.name}
                    </span>
                  </button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`移除实例 ${instance.name}`}
                    title="移除实例"
                    onClick={() => {
                      const linked = workspace.connections.some((wire) => wire.from.instanceId === instance.id || wire.to.instanceId === instance.id);
                      if (linked && !window.confirm(`移除“${instance.name}”并断开关联接线？`)) return;
                      apply(() => removeInstance(workspace, instance.id));
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {device ? (
            <details className="mt-3 border-t pt-3" open={!count}>
              <summary className="cursor-pointer text-[13px] font-medium text-primary">添加场景设备</summary>
              <form
                className="mt-4 space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const instanceName = name.trim() || nextInstanceName(workspace, device.model);
                  if (workspace.instances.some((instance) => instance.name === instanceName)) {
                    setError("场景中已有同名实例，请换一个名称。");
                    return;
                  }
                  const next = apply(() => addInstance(workspace, packageKey(device), instanceName));
                  if (next) setName("");
                }}
              >
                <label className="block">
                  <span className="field-label">已安装型号</span>
                  <select className={selectStyle} value={packageKey(device)} onChange={(event) => setChoice(event.target.value)}>
                    {signalPackages.map((item) => (
                      <option key={packageKey(item)} value={packageKey(item)}>
                        {item.manufacturer} · {item.model} · {item.revision}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="field-label">实例名称</span>
                  <Input maxLength={160} value={name} placeholder={nextInstanceName(workspace, device.model)} onChange={(event) => setName(event.target.value)} />
                </label>
                <Button className="w-full" size="sm" variant="outline" type="submit">
                  <Plus />添加实例
                </Button>
              </form>
            </details>
          ) : (
            <p className="mt-3 text-xs leading-6 text-muted-foreground">先安装信号设备，再添加场景实例。</p>
          )}
        </aside>
        <div className="min-w-0 space-y-4">
          {selected && selectedDevice ? (
            <SignalBench
              key={topologyKey}
              workspace={workspace}
              device={selectedDevice}
              instance={selected}
              apply={apply}
              onSelect={(id) => setSelection({ count, id })}
              onLocatePort={(instanceId, portId) => setWireRequest({ instanceId, portId, nonce: Date.now() })}
            />
          ) : (
            <section className="surface engineering-grid flex min-h-64 flex-col items-center justify-center gap-4 p-6 text-center">
              <Cable className="size-8 text-primary" />
              <h2 className="text-lg font-semibold">{device ? "添加第一个设备实例" : "从一组信号接线开始"}</h2>
              <p className="text-sm text-muted-foreground">将输出接到另一个设备的输入端口，步进查看信号变化。</p>
              <div className="flex flex-wrap justify-center gap-2">
                {!device && (
                  <Button asChild>
                    <Link to={studioHref({ view: "resources", section: "author" })}>
                      创建设备<ArrowRight />
                    </Link>
                  </Button>
                )}
                <Button asChild variant="outline">
                  <Link to={studioHref({ view: "workbench", exampleId: "wiring-demo" })}>试跑接线算例</Link>
                </Button>
              </div>
            </section>
          )}
          {count > 0 && <Connections workspace={workspace} packages={packages} apply={apply} wireRequest={wireRequest} />}
        </div>
      </div>
    </div>
  );
}
