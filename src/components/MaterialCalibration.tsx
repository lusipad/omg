import { useMemo, useState } from "react";
import { Activity, CheckCircle2, RotateCcw, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { MaterialRow } from "@contracts/import-catalog";
import { createCalibratedPackage } from "@contracts/material-calibration";
import type { DevicePackage } from "@contracts/twin-device";

type Props = { material: MaterialRow; onInstall: (pkg: DevicePackage) => void };

function initialForm(material: MaterialRow) {
  const source = material.source ?? "";
  const hasUrl = /^https?:\/\//i.test(source);
  return {
    manufacturer: material.manufacturer ?? "", model: material.model ?? "", revision: "",
    title: material.name, url: hasUrl ? source : "", locator: hasUrl ? "" : source,
    excerpt: material.notes && material.notes.length <= 16_000 ? material.notes : "",
    inputLabel: "", inputUnit: "", outputLabel: "", outputUnit: "", x1: "", y1: "", x2: "", y2: "",
  };
}

type Form = ReturnType<typeof initialForm>;
const identityFields = [
  ["manufacturer", "制造商或制作者", "填写厂商或自制设备的制作者"], ["model", "设备型号", "填写型号或自定义编号"],
  ["revision", "设备包修订", "此份标定的修订号"],
] as const;
const portFields = [
  ["inputLabel", "输入名称", "例如压力"], ["inputUnit", "输入单位", "例如 kPa，无量纲填 1"],
  ["outputLabel", "输出名称", "例如电流"], ["outputUnit", "输出单位", "例如 mA，无量纲填 1"],
] as const;
const pointFields = [
  ["x1", "第一点输入"], ["y1", "第一点输出"], ["x2", "第二点输入"], ["y2", "第二点输出"],
] as const;
const sourceFields = [
  ["title", "资料标题", "手册或实测记录名称"], ["locator", "证据位置", "例如第 3 页、台架记录编号"],
  ["url", "资料链接（可选）", "本地资料可留空"],
] as const;

function sliderBounds(aStr: string, bStr: string, defaultMax: number) {
  const vals = [Number(aStr), Number(bStr)].filter(v => Number.isFinite(v));
  if (!vals.length) return { min: 0, max: defaultMax, step: defaultMax <= 25 ? 0.1 : 1 };
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = Math.max(hi - lo, defaultMax * 0.25, 1);
  const min = Math.floor(Math.min(0, lo - span * 0.25));
  const max = Math.ceil(Math.max(defaultMax, hi + span * 0.25));
  const step = (max - min) <= 40 ? 0.1 : (max - min) <= 400 ? 0.5 : 1;
  return { min, max, step };
}

function formatNum(value: number) {
  if (!Number.isFinite(value)) return "—";
  return Number(value.toPrecision(5)).toString();
}

function CalibrationEditor({ material, onInstall }: Props) {
  const baseline = useMemo(() => initialForm(material), [material]);
  const [form, setForm] = useState<Form>(() => initialForm(material));
  const [confirmed, setConfirmed] = useState(false);
  const [preview, setPreview] = useState<DevicePackage | null>(null);
  const [installedOnce, setInstalledOnce] = useState(false);
  const [probeRatio, setProbeRatio] = useState(0.5);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");

  const dirty = useMemo(() => {
    if (confirmed) return true;
    return (Object.keys(baseline) as (keyof Form)[]).some(key => form[key] !== baseline[key]);
  }, [form, baseline, confirmed]);

  const xBounds = useMemo(() => sliderBounds(form.x1, form.x2, 100), [form.x1, form.x2]);
  const yBounds = useMemo(() => sliderBounds(form.y1, form.y2, 20), [form.y1, form.y2]);

  const liveLine = useMemo(() => {
    const x1 = Number(form.x1), y1 = Number(form.y1), x2 = Number(form.x2), y2 = Number(form.y2);
    const hasAll = form.x1.trim() !== "" && form.y1.trim() !== "" && form.x2.trim() !== "" && form.y2.trim() !== "";
    if (!hasAll || ![x1, y1, x2, y2].every(Number.isFinite)) return null;
    if (x1 === x2) return { invalid: "两个标定点的输入值不能相同。" as const };
    const gain = (y2 - y1) / (x2 - x1);
    const offset = y1 - gain * x1;
    const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
    const spanX = maxX - minX;
    const extMinX = minX - spanX * 0.25;
    const extMaxX = maxX + spanX * 0.25;
    const probeX = extMinX + (extMaxX - extMinX) * probeRatio;
    const probeY = gain * probeX + offset;
    const inRange = probeX >= minX && probeX <= maxX;
    return { invalid: null, x1, y1, x2, y2, gain, offset, minX, maxX, extMinX, extMaxX, probeX, probeY, inRange };
  }, [form.x1, form.y1, form.x2, form.y2, probeRatio]);

  function edit(key: keyof Form, value: string) {
    setForm(previous => ({ ...previous, [key]: value }));
    setConfirmed(false); setPreview(null); setInstalledOnce(false); setError(""); setNotice("");
  }

  function restoreBaseline() {
    setForm(baseline);
    setConfirmed(false);
    setPreview(null);
    setInstalledOnce(false);
    setProbeRatio(0.5);
    setError("");
    setNotice("已恢复默认基准值。");
  }

  function textField([key, caption, hint]: readonly [keyof Form, string, string]) {
    return <label key={key} className="min-w-0">
      <span className="field-label">{caption}</span>
      <Input value={form[key]} placeholder={hint} onChange={event => edit(key, event.target.value)} />
    </label>;
  }

  function generate() {
    setError(""); setNotice(""); setPreview(null);
    try {
      for (const [key, caption] of pointFields) {
        if (!form[key].trim() || !Number.isFinite(Number(form[key]))) throw new Error(`请填写${caption}的有限数值。`);
      }
      setPreview(createCalibratedPackage({ ...form, confirmedLinear: confirmed,
        inputPoints: [Number(form.x1), Number(form.x2)], outputPoints: [Number(form.y1), Number(form.y2)],
      }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "无法生成标定草案。"); }
  }

  function install() {
    if (!preview) return;
    try {
      onInstall(preview);
      setPreview(null); setInstalledOnce(true); setError(""); setNotice("已安装标定设备并绑定此物料。");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "安装标定设备失败。"); }
  }

  const rule = preview?.rules[0], points = preview?.calibration?.inputPoints;
  const statusBadge = installedOnce
    ? { text: "已安装绑定", cls: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300" }
    : preview
      ? { text: "草案已生成 · 待安装", cls: "border-primary/40 bg-primary/10 text-primary" }
      : dirty
        ? { text: "有未保存改动", cls: "border-amber-500/40 bg-amber-500/10 text-amber-300" }
        : { text: "默认基准", cls: "border-border bg-secondary/60 text-muted-foreground" };

  return <details className="surface-inset rounded-lg px-3.5 py-2.5">
    <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm font-medium">
      <span className="inline-flex items-center gap-1.5">
        <SlidersHorizontal size={14} className="text-primary" />
        按两点标定建模
      </span>
      <span className={`status-pill ${statusBadge.cls}`}>{statusBadge.text}</span>
    </summary>
    <div className="mt-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 text-xs">
        <span className="text-muted-foreground">可通过滑块与数值框双向调整两个实测标定点，实时查看线性增益与外推区间。</span>
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={!dirty} onClick={restoreBaseline}>
          <RotateCcw className="size-3.5" />恢复默认基准值
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">{identityFields.map(textField)}</div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{portFields.map(textField)}</div>

      <div className="grid gap-3 sm:grid-cols-2">
        {pointFields.map(([key, caption]) => {
          const isX = key.startsWith("x");
          const bounds = isX ? xBounds : yBounds;
          const unit = isX ? form.inputUnit : form.outputUnit;
          const numeric = Number(form[key]);
          const sliderVal = form[key].trim() !== "" && Number.isFinite(numeric)
            ? Math.min(bounds.max, Math.max(bounds.min, numeric))
            : bounds.min;
          return (
            <div key={key} className="rounded-md border bg-background/50 p-2.5">
              <label className="block min-w-0">
                <span className="field-label break-all">
                  <span>{caption}{unit && `（${unit}）`}</span>
                  <span className="mono text-[11px] text-muted-foreground">{form[key] || "未填"}</span>
                </span>
                <Input type="number" step="any" value={form[key]} onChange={event => edit(key, event.target.value)} />
              </label>
              <input
                type="range"
                aria-label={`${caption}滑块`}
                min={bounds.min}
                max={bounds.max}
                step={bounds.step}
                value={sliderVal}
                onChange={event => edit(key, event.target.value)}
                className="mt-2 h-4 w-full accent-primary"
              />
            </div>
          );
        })}
      </div>

      {liveLine && (
        <section aria-label="两点线性标定实时预览" className="rounded-lg border border-border/80 bg-background/60 p-3 text-xs">
          {liveLine.invalid ? (
            <p className="text-amber-300">{liveLine.invalid}</p>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <Activity size={13} className="text-primary" />
                  实时拟合关系
                </span>
                <span className="mono text-primary">
                  {form.outputLabel || "y"} = {formatNum(liveLine.gain)} × {form.inputLabel || "x"} {liveLine.offset < 0 ? "−" : "+"} {formatNum(Math.abs(liveLine.offset))}
                </span>
              </div>
              {(() => {
                const { x1, y1, x2, y2, extMinX, extMaxX, gain, offset, probeX, probeY } = liveLine;
                const yExtA = gain * extMinX + offset;
                const yExtB = gain * extMaxX + offset;
                const minY = Math.min(y1, y2, yExtA, yExtB);
                const maxY = Math.max(y1, y2, yExtA, yExtB);
                const spanY = Math.max(maxY - minY, 1e-6);
                const spanX = Math.max(extMaxX - extMinX, 1e-6);
                const px = (x: number) => 24 + ((x - extMinX) / spanX) * 272;
                const py = (y: number) => 86 - ((y - minY) / spanY) * 68;
                return (
                  <svg viewBox="0 0 320 104" role="img" aria-label="两点标定直线示意图" className="h-28 w-full rounded bg-[#10141a]">
                    <line x1="24" y1="86" x2="296" y2="86" stroke="rgba(148,163,184,0.25)" strokeWidth="1" />
                    <line x1="24" y1="18" x2="24" y2="86" stroke="rgba(148,163,184,0.25)" strokeWidth="1" />
                    <line x1={px(extMinX)} y1={py(yExtA)} x2={px(extMaxX)} y2={py(yExtB)} stroke="rgba(148,163,184,0.45)" strokeWidth="1.5" strokeDasharray="4 4" />
                    <line x1={px(x1)} y1={py(y1)} x2={px(x2)} y2={py(y2)} stroke="hsl(18 100% 61%)" strokeWidth="2.4" />
                    <line x1={px(probeX)} y1="18" x2={px(probeX)} y2="86" stroke="rgba(56,189,248,0.45)" strokeWidth="1" strokeDasharray="2 2" />
                    <circle cx={px(x1)} cy={py(y1)} r="4" fill="hsl(18 100% 61%)" />
                    <circle cx={px(x2)} cy={py(y2)} r="4" fill="hsl(18 100% 61%)" />
                    <circle cx={px(probeX)} cy={py(probeY)} r="3.5" fill="#38bdf8" />
                    <text x={px(x1) + 6} y={Math.max(14, py(y1) - 6)} fill="#e2e8f0" fontSize="9">P1</text>
                    <text x={px(x2) + 6} y={Math.max(14, py(y2) - 6)} fill="#e2e8f0" fontSize="9">P2</text>
                  </svg>
                );
              })()}
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex min-w-[10rem] flex-1 items-center gap-2">
                  <span className="shrink-0 text-muted-foreground">试算检验点</span>
                  <input
                    type="range"
                    aria-label="试算检验点滑块"
                    min={0}
                    max={1}
                    step={0.01}
                    value={probeRatio}
                    onChange={e => setProbeRatio(e.currentTarget.valueAsNumber)}
                    className="h-4 flex-1 accent-sky-400"
                  />
                </label>
                <span className="mono text-foreground">
                  {formatNum(liveLine.probeX)} {form.inputUnit} → {formatNum(liveLine.probeY)} {form.outputUnit}
                </span>
                <span className={`status-pill ${liveLine.inRange ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300" : "border-amber-500/40 bg-amber-500/10 text-amber-300"}`}>
                  {liveLine.inRange ? "标定区间内" : "区间外外推"}
                </span>
              </div>
            </div>
          )}
        </section>
      )}

      <div className="grid gap-3 sm:grid-cols-3">{sourceFields.map(textField)}</div>
      <label className="block"><span className="field-label">手册摘录或实测记录</span>
        <Textarea value={form.excerpt} placeholder="填写两个标定点的资料依据" onChange={event => edit("excerpt", event.target.value)} /></label>
      <label className="flex items-start gap-2 text-xs leading-5">
        <input type="checkbox" checked={confirmed} className="mt-1 accent-primary" onChange={event => {
          setConfirmed(event.target.checked); setPreview(null); setError(""); setNotice("");
        }} />
        <span>我确认使用线性关系连接这两个标定点，区间外按同一直线外推。</span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={generate}>生成标定草案</Button>
        {dirty && <Button type="button" variant="ghost" size="sm" onClick={restoreBaseline}><RotateCcw className="size-3.5" />重置</Button>}
      </div>
      {preview && rule?.op === "linear" && points && <section aria-label="标定草案" className="space-y-2 rounded-md border border-primary/35 bg-primary/[0.06] p-3 text-xs">
        <p className="font-medium text-foreground">{preview.manufacturer} · {preview.model} · {preview.revision}</p>
        <p className="mono break-words text-primary">{form.outputLabel} = {rule.gain} × {form.inputLabel} {rule.offset < 0 ? "−" : "+"} {Math.abs(rule.offset)}</p>
        <p className="text-muted-foreground">增益 {rule.gain}，偏置 {rule.offset} {form.outputUnit}。输入标定区间为 {Math.min(...points)} 至 {Math.max(...points)} {form.inputUnit}，超出后仍按此公式外推。</p>
        <Button type="button" size="sm" onClick={install}><CheckCircle2 className="size-3.5" />安装并绑定此物料</Button>
      </section>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {notice && <p role="status" className="text-xs text-primary">{notice}</p>}
    </div>
  </details>;
}

export default function MaterialCalibration(props: Props) {
  return <CalibrationEditor key={props.material.id} {...props} />;
}
