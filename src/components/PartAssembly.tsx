import { useMemo, useState } from "react";
import { ArrowLeft, Check, Package, PackagePlus, Save } from "lucide-react";
import { CNC_SLOTS, fixtureTrial, resolveFixture } from "@contracts/cnc-hardware";
import { isBuiltMotor } from "@contracts/drive-motor";
import { buildComponent, componentNames, componentSlots, draftComponentParts, resolveComponentParts, type WorkshopKind } from "@contracts/machine-parts";
import { packageKey, type DevicePackage } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { Button } from "./ui/button";
import DriveBom from "./DriveBom";
import PartTrial from "./PartTrial";

type Props = {
  project: TwinWorkspace;
  kind: WorkshopKind;
  mountedKey?: string;
  stockWidthMm?: number;
  fromZero?: boolean;
  onBack: () => void;
  onInstall: (next: TwinWorkspace, key: string) => void;
  onPreview: (csv: string, name: string, packages: DevicePackage[]) => void;
};

export default function PartAssembly({ project, kind, mountedKey, stockWidthMm, fromZero, onBack, onInstall, onPreview }: Props) {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const cnc = CNC_SLOTS.some(id => id === kind);
  const slots = useMemo(() => {
    const source = fromZero && kind === "spindle" ? { ...project, packages: project.packages.filter(isBuiltMotor) } : project;
    return componentSlots(source, kind);
  }, [project, kind, fromZero]);
  const positions = slots.map(slot => ({ ...slot, selected: slot.options.find(option => option.key === choices[slot.id]) }));
  const groups = new Set(slots.map(slot => slot.groupLabel));
  const missing = positions.filter(slot => !slot.selected);
  const complete = missing.length === 0;
  const preview = useMemo(() => {
    try {
      if (!complete) return { draft: draftComponentParts(project, kind, choices) };
      const built = buildComponent(project, kind, choices);
      let warning = "";
      if (kind === "fixture") {
        const fixture = resolveFixture(built.workspace, built.componentKey);
        try { fixtureTrial(fixture, undefined, stockWidthMm); }
        catch (cause) { warning = (cause as Error).message; }
      }
      return { ...built, warning };
    }
    catch (cause) { return { issue: cause instanceof Error ? cause.message : "装配失败，请核对选件。" }; }
  }, [project, kind, choices, complete, stockWidthMm]);
  const current = "workspace" in preview ? preview : null;
  const issue = "issue" in preview ? preview.issue : error;
  const setupKey = JSON.stringify([kind, choices, current?.componentKey]);

  function fillRemaining() {
    const next = { ...choices };
    // 配对件在目录中按相同导程或缸径排列，补齐另一件时沿用手选档位。
    const pair = kind === "screw" ? ["shaft", "nut"] : kind === "fixture" ? ["barrel", "piston"] : [];
    const chosen = positions.find(slot => slot.selected && pair.includes(slot.id));
    const match = chosen ? chosen.options.findIndex(option => option.key === choices[chosen.id]) : 0;
    for (const slot of missing) {
      const index = pair.includes(slot.id) ? match : 0;
      if (slot.options.length) next[slot.id] = slot.options[index].key;
    }
    setChoices(next);
    setError("");
  }

  function install() {
    if (!current) return;
    try { onInstall(current.workspace, current.componentKey); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "保存失败，请核对当前工程。"); }
  }

  function reuse() {
    if (!mountedKey) return;
    try {
      const parts = resolveComponentParts(project, mountedKey, kind);
      if (fromZero && kind === "spindle" && !isBuiltMotor(parts.motor)) {
        throw new Error("这套主轴使用了教学电机。请选用从六个零件装成的电机。");
      }
      setChoices(Object.fromEntries(slots.map(slot => [slot.id, packageKey(parts[slot.id])])));
      setError("");
    } catch (cause) { setError((cause as Error).message); }
  }

  return <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
    <header className="border-b bg-card/70">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-7">
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft />{cnc ? "返回 CNC" : "返回直线轴"}</Button>
        <span role="status" className="text-sm text-muted-foreground">已装 <strong className="font-mono text-foreground">{slots.length - missing.length} / {slots.length}</strong> 个位置</span>
      </div>
    </header>
    <div className="mx-auto max-w-[1280px] space-y-5 px-4 py-5 sm:px-7 sm:py-8">
      <div className="grid min-w-0 gap-5 lg:grid-cols-[1.1fr_1fr]">
        <section className="surface min-w-0 space-y-4 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">从零装配{componentNames[kind]}</h2>
            <div className="flex flex-wrap gap-2">
              {mountedKey && <Button variant="outline" size="sm" onClick={reuse}>沿用已装零件</Button>}
              <Button variant="outline" size="sm" disabled={!missing.some(slot => slot.options.length)} onClick={fillRemaining}><PackagePlus />装入推荐零件</Button>
            </div>
          </div>
          <p className="text-xs leading-5 text-muted-foreground">选择零件即可装入，选“未安装”可拆下。推荐零件只填补空位。</p>
          {Array.from(groups, group => <fieldset key={group ?? kind} className="min-w-0">
            {groups.size > 1 && <legend className="mb-2 text-sm font-semibold">{group ?? "直接安装"}</legend>}
            <div className={slots.length > 4 ? "grid min-w-0 gap-3 sm:grid-cols-2" : "grid min-w-0 gap-3"}>
              {positions.filter(slot => slot.groupLabel === group).map(slot => <label key={slot.id} className="block min-w-0">
                <span className="field-label">{slot.label}<span className="font-mono text-muted-foreground">×{slot.quantity}</span></span>
                <select aria-label={slot.label} className="h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm"
                  disabled={!slot.options.length} value={slot.selected?.key ?? ""} onChange={e => {
                    setChoices({ ...choices, [slot.id]: e.target.value });
                    setError("");
                  }}>
                  <option value="">未安装</option>
                  {slot.options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
                </select>
                {!slot.options.length && <span className="mt-1 block text-xs text-amber-300">
                  {fromZero ? "请先在电机装配页用六个零件装好并保存电机。" : "请先在电机装配页保存一台电机。"}
                </span>}
              </label>)}
            </div>
          </fieldset>)}
          {current?.warning && <p role="status" className="break-words text-sm text-amber-300">{current.warning}</p>}
          {issue && <p role="alert" className="break-words text-sm text-destructive">{issue}</p>}
          <Button disabled={!current} onClick={install}><Save />{cnc ? "保存并装回 CNC" : "保存并装回直线轴"}</Button>
        </section>
        {current ? <DriveBom key={setupKey} workspace={current.workspace} rootKey={current.componentKey} onPreview={onPreview} />
          : preview.draft?.parts.length ? <DriveBom key={setupKey} workspace={preview.draft.workspace}
            draft={{ title: componentNames[kind], parts: preview.draft.parts }} onPreview={onPreview} />
          : <section className="surface min-w-0 space-y-3 p-4 sm:p-5">
            <h3 className="flex items-center gap-2 font-semibold"><Package className="size-4 text-primary" />装配清单</h3>
            <ul className="thin-scrollbar max-h-[28rem] divide-y overflow-y-auto rounded-lg border bg-background/40 text-sm">
              {positions.map(slot => <li key={slot.id} className="flex items-baseline justify-between gap-3 p-3">
                <div className="min-w-0 break-words">
                  <span>{slot.label}</span>
                  <p className="mt-1 text-xs text-muted-foreground">{slot.selected?.label ?? "待安装"}</p>
                </div>
                <span className="flex shrink-0 items-center gap-2 font-mono">{slot.selected && <Check className="size-4 text-emerald-300" />}×{slot.quantity}</span>
              </li>)}
            </ul>
            <p className="text-xs leading-5 text-muted-foreground">装入零件后即可核对 BOM，装齐并通过校验后可以试算。</p>
          </section>}
      </div>
      {current && <PartTrial key={setupKey} workspace={current.workspace} kind={kind} componentKey={current.componentKey} stockWidthMm={stockWidthMm} />}
    </div>
  </div>;
}
