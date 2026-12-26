import { useState } from "react";
import { Boxes, Download, Settings2 } from "lucide-react";
import type { ModelRef } from "@contracts/import-catalog";
import { PICK_PLACE_EXAMPLE } from "@contracts/robot-examples";
import { Button } from "@/components/ui/button";

const slots = [
  { key: "arm", label: "机械臂组件", defaultName: "UR5e（目录模型包）" },
  { key: "gripper", label: "夹爪组件", defaultName: "Robotiq 2F-85（目录模型包）" },
  { key: "part", label: "工件组件", defaultName: "30 mm 自由方块（独立工件）" },
] as const;
const measurementHint = "接触证据口径：夹爪默认上举 50 mm。运行后查看下方「接触与抬升对照」及「阶段观测记录」，对比“夹紧保持”与“悬空保持”的工件 ΔZ 与夹爪参考 ΔZ，验证是否靠接触摩擦随夹爪抬升。";

type Props = {
  models: readonly ModelRef[];
  assembled: boolean;
  busy: boolean;
  partUrl: string;
  onChange: () => void;
  onAssemble: (arm?: ModelRef, gripper?: ModelRef, part?: ModelRef) => void;
};

export default function PickPlaceAssembly({ models, assembled, busy, partUrl, onChange, onAssemble }: Props) {
  const [selected, setSelected] = useState({ arm: "", gripper: "", part: "" });
  const [adjusting, setAdjusting] = useState(false);
  const selectedParts = slots.map(({ key }) => models.find((model) => model.id === selected[key]));
  const missing = slots.find(({ key }, i) => selected[key] && !selectedParts[i]);

  if (assembled && !adjusting) return <div aria-label="取放工位组件" className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
    <details className="min-w-0 flex-1 text-xs leading-5 text-muted-foreground">
      <summary className="cursor-pointer font-medium text-foreground">工位组件与观测方法</summary>
      <p className="mt-2 break-all">{slots.map((slot, i) => selectedParts[i]?.name ?? slot.defaultName).join(" + ")}</p>
      <p>{measurementHint}</p>
    </details>
    <Button size="sm" variant="ghost" onClick={() => setAdjusting(true)}><Settings2 />调整组件</Button>
  </div>;

  return <form aria-label="取放工位组件" className="surface grid min-w-0 overflow-hidden lg:grid-cols-[minmax(0,1.3fr)_minmax(22rem,1fr)]" onSubmit={(event) => {
    event.preventDefault();
    if (busy || missing) return;
    setAdjusting(false);
    onAssemble(selectedParts[0], selectedParts[1], selectedParts[2]);
  }}>
    <figure className="grid min-w-0 grid-rows-[1fr_auto] bg-[#d5dddd]">
      <img className="h-[clamp(160px,48vw,300px)] w-full self-center object-contain lg:h-auto"
        src={`${import.meta.env.BASE_URL}robots/${PICK_PLACE_EXAMPLE.id}/preview.webp`} alt="默认取放工位的夹爪提起方块" />
      <figcaption className="bg-background px-5 py-3 text-xs text-muted-foreground">默认组件示意 · 组装后可旋转模型，运行并核对工件抬升量。</figcaption>
    </figure>
    <div className="min-w-0 space-y-4 self-center p-5 sm:p-7 lg:p-8">
    <div className="space-y-2">
      <h3 className="text-xl font-semibold">{assembled ? "调整工位组件" : "选择取放组件"}</h3>
      <p className="text-sm leading-6 text-muted-foreground">使用默认组合，或从本机工程选择已安装的模型。</p>
    </div>
    <div className="grid min-w-0 gap-3">
      {slots.map((slot,i) => <label key={slot.key} className="min-w-0">
        <span className="mb-2 flex items-center gap-2 text-[13px] font-medium"><span className="mono text-xs text-primary">0{i + 1}</span>{slot.label}</span>
        <select aria-label={slot.label} className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm" value={selected[slot.key]} onChange={(event) => {
          const id = event.target.value;
          onChange(); setSelected((previous) => ({ ...previous, [slot.key]: id }));
        }}>
          <option value="">{slot.defaultName}</option>
          {models.length > 0 && <optgroup label="本机已安装模型">{models.map((model) => <option value={model.id} key={model.id}>
            {model.name} · {model.entry} · {model.id.slice(0, 10)}
          </option>)}</optgroup>}
        </select>
      </label>)}
    </div>
    {missing && <p role="alert" className="text-sm text-destructive">选定的{missing.label}已不在当前模型库，请重新选择。</p>}
    <div className="flex flex-wrap items-center gap-3">
      <Button className="h-10 max-sm:flex-1" type="submit" disabled={busy || Boolean(missing)}><Boxes />{busy ? "正在组装…" : "组装取放工位"}</Button>
      <a href={partUrl} download className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><Download className="size-3.5" />下载 30 mm 自由方块</a>
      {assembled && <Button type="button" size="sm" variant="ghost" onClick={() => setAdjusting(false)}>收起组件</Button>}
    </div>
    <p className="border-t pt-3 text-xs leading-5 text-muted-foreground">{measurementHint}</p>
    </div>
  </form>;
}
