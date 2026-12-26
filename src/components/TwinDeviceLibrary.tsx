import { lazy, Suspense, useCallback, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Box,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  FileJson,
  FileUp,
  Gauge,
  Link2,
  Loader2,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { IS_PAGES } from "@/const";
import { useCancelOnNewImport } from "@/hooks/useWorkbenchImport";
import { fetchSourceArtifactFromPdf, fetchSourceArtifactFromUrl } from "@/lib/twin-source-text";
import type { DeviceDraftPatch, WorkbenchImportOptions } from "@/lib/workbench-import";
import { trpc } from "@/providers/trpc";
import type { MaterialRow } from "@contracts/import-catalog";
import {
  modelExtractionPrompt,
  verifyAndBuildExtractedDevice,
  type ModelExtractionRequest,
} from "@contracts/model-extraction";
import { listRegisteredModels, modelKey } from "@contracts/model-registry";
import { SourceGateError, type SourceArtifact } from "@contracts/source-artifact";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import { packageKey, parseDevicePackage, type DevicePackage } from "@contracts/twin-device";
import { deviceExtractionPrompt, deviceSourceFromMaterial, generateDevicePackage, inovanceSource, suggestSourceMetadata, type DeviceSourceInput } from "@contracts/twin-extract";

import type { StudioTarget } from "@contracts/studio-navigation";
import { VisionIntakePanel } from "./VisionIntakePanel";

const emptySource: DeviceSourceInput = { manufacturer: "", model: "", revision: "", title: "", url: "", locator: "", text: "" };
const LocalLeafForm = lazy(() => import("./DeviceCompositionEditor").then(module => ({ default: module.LocalLeafForm })));
const MotorAssemblyForm = lazy(() => import("./MotorAssemblyForm"));
const sourceFields = [
  { key: "manufacturer", label: "制造商", hint: "资料中的制造商名称" },
  { key: "model", label: "设备型号", hint: "完整订货型号" },
  { key: "revision", label: "设备包版本", hint: "例如 1.0" },
  { key: "title", label: "资料标题", hint: "制造商手册或规格页名称" },
  { key: "locator", label: "证据位置", hint: "页码、章节或规格表名" },
] as const;
type SourceKey = Exclude<keyof DeviceSourceInput, "text">;
const metadataKeys: SourceKey[] = [...sourceFields.map(({ key }) => key), "url"];

function message(cause: unknown) {
  return cause instanceof Error ? cause.message : "操作失败，请重新尝试。";
}

function isSampleUrl(value: string) {
  try {
    const url = new URL(value);
    const sample = new URL(inovanceSource.url);
    return url.origin === sample.origin && decodeURI(url.pathname) === decodeURI(sample.pathname);
  } catch {
    return false;
  }
}

function isValidHttpUrl(value: string) {
  if (!value.trim()) return true;
  try {
    const u = new URL(value.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function formatCompact(value: number, digits = 3) {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1000 || (Math.abs(value) > 0 && Math.abs(value) < 0.001)) {
    return value.toExponential(2);
  }
  return Number(value.toPrecision(digits)).toString();
}

function parseLooseJson(raw: string): { ok: true; data: unknown } | { ok: false; error: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const unwrapped = trimmed.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
    return { ok: true, data: JSON.parse(unwrapped) as unknown };
  } catch (cause) {
    return { ok: false, error: cause instanceof Error ? cause.message : "JSON 语法有误" };
  }
}

function computeMotorKitPreview(workspace: TwinWorkspace, initialMotorPartKey?: string) {
  const stators = workspace.packages.filter(p => p.motorPhysics?.kind === "stator");
  const rotors = workspace.packages.filter(p => p.motorPhysics?.kind === "rotor");
  const bearings = workspace.packages.filter(p => p.motorPhysics?.kind === "bearing");
  const initial = workspace.packages.find(p => packageKey(p) === initialMotorPartKey);
  const fit = initial?.motorPhysics?.fit;
  const stator = (initial?.motorPhysics?.kind === "stator" ? initial : undefined)
    ?? stators.find(p => !fit || p.motorPhysics?.fit === fit) ?? stators[0];
  const targetFit = stator?.motorPhysics?.fit ?? fit;
  const rotor = (initial?.motorPhysics?.kind === "rotor" ? initial : undefined)
    ?? rotors.find(p => !targetFit || p.motorPhysics?.fit === targetFit) ?? rotors[0];
  const bearing = (initial?.motorPhysics?.kind === "bearing" ? initial : undefined)
    ?? bearings.find(p => !targetFit || p.motorPhysics?.fit === targetFit) ?? bearings[0];

  if (!stator || !rotor || !bearing) {
    return { ready: false as const, counts: { stator: stators.length, rotor: rotors.length, bearing: bearings.length } };
  }
  const sr = stator.composition?.ratings ?? {};
  const rr = rotor.composition?.ratings ?? {};
  const br = bearing.composition?.ratings ?? {};
  const polePairs = sr.polePairs?.value;
  const windingTurns = sr.windingTurns?.value;
  const windingFactor = sr.windingFactor?.value;
  const phaseResistanceOhm = sr.phaseResistanceOhm?.value;
  const qInductanceH = sr.qInductanceH?.value;
  const currentLimitA = sr.windingCurrentLimitA?.value;
  const statorBoreMm = sr.statorBoreMm?.value;
  const rotorFluxWb = rr.rotorFluxWb?.value;
  const rotorInertiaKgM2 = rr.rotorInertiaKgM2?.value;
  const rotorDiameterMm = rr.rotorDiameterMm?.value;
  const bearingViscousNmS = br.bearingViscousNmS?.value;

  const kt = (polePairs && windingTurns && windingFactor && rotorFluxWb)
    ? 1.5 * polePairs * windingTurns * windingFactor * rotorFluxWb
    : undefined;
  const peakTorque = kt && currentLimitA ? kt * currentLimitA : undefined;
  const radialAirGapMm = (statorBoreMm !== undefined && rotorDiameterMm !== undefined)
    ? (statorBoreMm - rotorDiameterMm) / 2
    : undefined;

  return {
    ready: true as const,
    stator,
    rotor,
    bearing,
    counts: { stator: stators.length, rotor: rotors.length, bearing: bearings.length },
    metrics: [
      { label: "派生转矩常数 Kt", value: kt !== undefined ? `${formatCompact(kt, 4)} N·m/A` : "待补参数", formula: "1.5·p·N·kw·Ψf" },
      { label: "估算峰值转矩", value: peakTorque !== undefined ? `${formatCompact(peakTorque, 4)} N·m` : "待补参数", formula: "Kt · Imax" },
      { label: "定子相电阻 Rs", value: phaseResistanceOhm !== undefined ? `${formatCompact(phaseResistanceOhm, 4)} Ω` : "待补", formula: qInductanceH !== undefined ? `Lq ${formatCompact(qInductanceH * 1000, 3)} mH` : "" },
      { label: "转子惯量 Jr", value: rotorInertiaKgM2 !== undefined ? `${formatCompact(rotorInertiaKgM2, 3)} kg·m²` : "待补", formula: bearingViscousNmS !== undefined ? `双轴承阻尼 ${formatCompact(bearingViscousNmS * 2, 3)} N·m·s/rad` : "" },
      { label: "径向气隙裕量", value: radialAirGapMm !== undefined ? `${formatCompact(radialAirGapMm, 3)} mm` : "待补", formula: radialAirGapMm !== undefined && radialAirGapMm <= 0 ? "干涉警告" : "单边气隙" },
    ],
  };
}

export default function TwinDeviceLibrary({ workspace, initialSource, incomingSource, initialMotorPartKey, onImportFile, onImportText, onPreviewDevice, onApplyVision, active = true }: {
  workspace: TwinWorkspace;
  initialMotorPartKey?: string;
  initialSource?: Partial<DeviceSourceInput>;
  incomingSource?: DeviceDraftPatch;
  active?: boolean;
  onImportFile: (file: File, hint?: WorkbenchImportOptions["hint"]) => void;
  onImportText: (text: string, name: string, options?: WorkbenchImportOptions) => void;
  onPreviewDevice: (device: DevicePackage, installed?: boolean) => void;
  onApplyVision?: (nextWorkspace: TwinWorkspace, options?: { openTarget?: StudioTarget; message?: string }) => void;
}) {
  const [mode, setMode] = useState<"source" | "package" | "leaf" | "motor">(initialMotorPartKey ? "motor" : "source");
  const [source, setSource] = useState<DeviceSourceInput>(() => ({ ...emptySource, ...initialSource }));
  const latestSource = useRef(source);
  useLayoutEffect(() => { latestSource.current = source; }, [source]);
  const [json, setJson] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<"url" | "pdf" | "ai" | null>(null);
  const [manualPrompt, setManualPrompt] = useState("");
  const [artifact, setArtifact] = useState<SourceArtifact | null>(null);
  const [gateHint, setGateHint] = useState("");
  const [targetModelKey, setTargetModelKey] = useState("auto");
  const [extractedJson, setExtractedJson] = useState("");
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const task = useRef<AbortController | null>(null);
  const textOrigin = useRef<{ url: string; text: string } | null>(null);
  const lastPatch = useRef<number | null>(null);
  const autofilled = useRef(new Set<SourceKey>());
  const sourceFile = useRef<HTMLInputElement>(null);
  const continuePdfFile = useRef<HTMLInputElement>(null);
  const packageFile = useRef<HTMLInputElement>(null);
  const aiStatus = trpc.twinAi.status.useQuery(undefined, { enabled: active && !IS_PAGES, retry: false, staleTime: 60_000 });
  const aiClient = trpc.useUtils().client;
  const componentModels = useMemo(() => listRegisteredModels().filter((m) => m.kind === "component"), []);
  const selectedModel = useMemo(
    () => componentModels.find((m) => modelKey(m) === targetModelKey),
    [componentModels, targetModelKey],
  );

  const motorKitPreview = useMemo(
    () => (mode === "motor" ? computeMotorKitPreview(workspace, initialMotorPartKey) : null),
    [mode, workspace, initialMotorPartKey],
  );

  const extractedPreview = useMemo(() => {
    const parsed = parseLooseJson(extractedJson);
    if (!parsed) return null;
    if (!parsed.ok) return { ok: false as const, error: parsed.error };
    const fieldsObj = parsed.data && typeof parsed.data === "object" && "fields" in parsed.data
      ? (parsed.data as { fields?: Record<string, { status?: string; value?: unknown; rawUnit?: string }> }).fields
      : undefined;
    if (!fieldsObj || typeof fieldsObj !== "object") {
      return { ok: true as const, confirmed: 0, total: 0, highlights: [] as { label: string; value: string }[] };
    }
    const entries = Object.entries(fieldsObj);
    const confirmed = entries.filter(([, f]) => f?.status === "confirmed").length;
    const highlights: { label: string; value: string }[] = [];
    const numOf = (k: string) => {
      const v = fieldsObj[k]?.value;
      return typeof v === "number" && Number.isFinite(v) ? v : undefined;
    };
    const pW = numOf("ratedPowerW");
    const tNm = numOf("ratedTorqueNm");
    const tPeak = numOf("peakTorqueNm");
    const nRpm = numOf("ratedSpeedRpm");
    const iA = numOf("motorRatedCurrentA");
    const jVal = numOf("rotorInertiaKgM2");
    if (pW !== undefined) highlights.push({ label: "额定功率", value: `${pW} ${fieldsObj.ratedPowerW?.rawUnit ?? "W"}` });
    if (tNm !== undefined) highlights.push({ label: "额定/峰值转矩", value: `${tNm}${tPeak !== undefined ? ` / ${tPeak}` : ""} N·m` });
    if (nRpm !== undefined) highlights.push({ label: "额定转速", value: `${nRpm} rpm` });
    if (jVal !== undefined) highlights.push({ label: "转子惯量", value: `${jVal} ${fieldsObj.rotorInertiaKgM2?.rawUnit ?? "kg·m²"}` });
    if (tNm !== undefined && iA !== undefined && iA > 0) {
      highlights.push({ label: "推导转矩常数 Kt", value: `${formatCompact(tNm / iA, 3)} N·m/A` });
    }
    return { ok: true as const, confirmed, total: entries.length, highlights };
  }, [extractedJson]);

  const packageJsonPreview = useMemo(() => {
    const parsed = parseLooseJson(json);
    if (!parsed) return null;
    if (!parsed.ok) return { ok: false as const, error: parsed.error };
    const obj = parsed.data && typeof parsed.data === "object" ? parsed.data as Record<string, unknown> : null;
    if (!obj) return { ok: false as const, error: "JSON 根节点应为对象" };
    const manufacturer = typeof obj.manufacturer === "string" ? obj.manufacturer : "";
    const model = typeof obj.model === "string" ? obj.model : "";
    const revision = typeof obj.revision === "string" ? obj.revision : "";
    const portsCount = Array.isArray(obj.ports) ? obj.ports.length : 0;
    const rulesCount = Array.isArray(obj.rules) ? obj.rules.length : 0;
    return { ok: true as const, manufacturer, model, revision, portsCount, rulesCount };
  }, [json]);

  const cancelRead = useCallback(() => task.current?.abort(), []);
  useCancelOnNewImport(cancelRead);
  useLayoutEffect(() => {
    if (!active) cancelRead();
    return cancelRead;
  }, [active, cancelRead]);

  function invalidate() {
    cancelRead();
    task.current = null;
    setBusy(null);
    setManualPrompt("");
    setError("");
    setNotice("");
  }

  function clearAutofilled(next: DeviceSourceInput) {
    for (const key of autofilled.current) next[key] = "";
    autofilled.current.clear();
  }

  function fillBlanks(next: DeviceSourceInput, hints: Partial<DeviceSourceInput>) {
    for (const key of metadataKeys) {
      const suggestion = hints[key];
      if (!next[key].trim() && suggestion) {
        next[key] = suggestion;
        autofilled.current.add(key);
      }
    }
  }

  function withUrl(current: DeviceSourceInput, url: string) {
    const next = { ...current, url };
    autofilled.current.delete("url");
    const origin = textOrigin.current;
    if (origin && url !== origin.url) {
      clearAutofilled(next);
      if (current.text === origin.text) next.text = "";
      textOrigin.current = null;
      setArtifact(null);
      setGateHint("");
    }
    return next;
  }

  function updateSource(key: keyof DeviceSourceInput, value: string) {
    invalidate();
    if (key === "url") setSource(withUrl(source, value));
    else {
      if (key !== "text") autofilled.current.delete(key);
      else {
        setArtifact(null);
        setGateHint("");
      }
      setSource({ ...source, [key]: value });
    }
  }

  function suggestFromText(text: string) {
    const next = { ...source, text };
    if (text !== artifact?.text) setArtifact(null);
    if (autofilled.current.has("model") && !text.toLowerCase().includes(source.model.toLowerCase())) {
      if (next.url === textOrigin.current?.url) next.url = "";
      clearAutofilled(next);
      textOrigin.current = null;
    }
    fillBlanks(next, suggestSourceMetadata(text));
    setSource(next);
  }

  function switchMode(next: typeof mode) {
    invalidate();
    setAttemptedSubmit(false);
    setMode(next);
  }

  function start(operation: NonNullable<typeof busy>) {
    invalidate();
    const controller = new AbortController();
    task.current = controller;
    setBusy(operation);
    return controller;
  }

  function finish(controller: AbortController) {
    if (task.current === controller) {
      task.current = null;
      setBusy(null);
    }
  }

  function applyManualToCurrentDraft(row: MaterialRow, filename: string) {
    const hints = deviceSourceFromMaterial(row, filename);
    const next = { ...latestSource.current, text: hints.text };
    if (next.url === textOrigin.current?.url) next.url = "";
    clearAutofilled(next);
    // 用户在预览里明确改过的标题和链接优先于原草稿，其他元数据只补空字段。
    if (row.name !== filename.replace(/\.[^./\\]+$/, "").trim()) next.title = hints.title;
    if (hints.url && hints.url === row.source?.trim()) next.url = hints.url;
    fillBlanks(next, hints);
    textOrigin.current = next.url && next.url === hints.url ? { url: next.url, text: next.text } : null;
    setSource(next); setMode("source"); setError(""); setNotice(`已带入“${row.name}”的手册正文。`);
  }

  const applyIncoming = useEffectEvent((patch: DeviceDraftPatch) => {
    invalidate();
    if (patch.kind === "manual") {
      applyManualToCurrentDraft(patch.row, patch.filename);
      return;
    }
    const next = withUrl(latestSource.current, patch.url);
    for (const field of ["title", "locator"] as const) {
      if (patch[field] !== undefined) {
        next[field] = patch[field];
        autofilled.current.delete(field);
      }
    }
    setSource(next); setMode("source");
  });
  useLayoutEffect(() => {
    if (incomingSource && lastPatch.current !== incomingSource.id) {
      lastPatch.current = incomingSource.id;
      applyIncoming(incomingSource);
    }
  }, [incomingSource]);

  function applyArtifactToSource(loaded: SourceArtifact, modeNote: string) {
    const next = { ...source, text: loaded.text };
    const defaultLocator = loaded.documentVersion
      ?? (loaded.pageCount > 1 ? `PDF 第 1–${loaded.pageCount} 页` : undefined);
    const meta = isSampleUrl(source.url)
      ? inovanceSource
      : {
        ...suggestSourceMetadata(loaded.text),
        ...(loaded.title ? { title: loaded.title } : {}),
        ...(defaultLocator ? { locator: defaultLocator } : {}),
      };
    fillBlanks(next, meta);
    if (loaded.sourceUrl && !next.url.trim()) next.url = loaded.sourceUrl;
    textOrigin.current = next.url.trim() ? { url: next.url, text: next.text } : null;
    setArtifact(loaded);
    setGateHint("");
    setSource(next);
    setNotice(modeNote);
  }

  async function readOfficialSource() {
    if (IS_PAGES) return;
    const controller = start("url");
    setGateHint("");
    try {
      if (!source.url.trim()) throw new Error("请先填写制造商官方资料链接。");
      const loaded = await fetchSourceArtifactFromUrl(source.url, controller.signal);
      if (controller.signal.aborted) return;
      const summary = loaded.classification === "html_series"
        ? "已读取系列概览页，请锁定具体订货号或补充选型表 PDF。"
        : `已读取官方资料正文${loaded.pageCount > 1 ? `（共 ${loaded.pageCount} 页）` : ""}，请核对型号和规格表。`;
      applyArtifactToSource(loaded, summary);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof SourceGateError) {
        setGateHint(cause.message);
      } else {
        setError(message(cause));
      }
    } finally {
      finish(controller);
    }
  }

  async function continueWithLocalPdf(file: File) {
    if (IS_PAGES) return;
    const controller = start("pdf");
    try {
      const loaded = await fetchSourceArtifactFromPdf(file, {
        sourceUrl: source.url.trim() || undefined,
        title: source.title.trim() || undefined,
      }, controller.signal);
      if (controller.signal.aborted) return;
      const note = `已载入本地 PDF（共 ${loaded.pageCount} 页，SHA-256 ${loaded.sha256.slice(0, 12)}…）${loaded.sourceUrl ? "，已继承原来源链接" : ""}。`;
      applyArtifactToSource(loaded, note);
    } catch (cause) {
      if (!controller.signal.aborted) setError(message(cause));
    } finally {
      finish(controller);
    }
  }

  function buildExtractionRequest(): ModelExtractionRequest {
    if (!selectedModel) throw new Error("请先选择目标行为模型。");
    const matchingArtifact = artifact && artifact.text.trim() === source.text.trim() ? artifact : null;
    const cleanUrl = source.url.trim() || undefined;
    return {
      manufacturer: source.manufacturer.trim(),
      model: source.model.trim(),
      revision: source.revision.trim(),
      modelRef: { id: selectedModel.id, version: selectedModel.version },
      artifact: matchingArtifact
        ? {
          sha256: matchingArtifact.sha256,
          title: source.title.trim() || matchingArtifact.title || source.model.trim() || "本地技术资料",
          ...(cleanUrl && { sourceUrl: cleanUrl }),
          ...(matchingArtifact.documentVersion && { documentVersion: matchingArtifact.documentVersion }),
          ...(matchingArtifact.pages.length <= 200 && { pages: matchingArtifact.pages }),
          text: source.text,
        }
        : {
          title: source.title.trim(),
          ...(cleanUrl && { sourceUrl: cleanUrl }),
          text: source.text,
        },
    };
  }

  function generate() {
    invalidate();
    setAttemptedSubmit(true);
    if (mode === "package") {
      onImportText(json, "粘贴的设备包 JSON", { hint: "json" });
      return;
    }
    try {
      onPreviewDevice(generateDevicePackage(source, !source.url.trim()));
    } catch (cause) {
      setError(message(cause));
    }
  }

  function verifyLocalExtraction() {
    invalidate();
    setAttemptedSubmit(true);
    try {
      const req = buildExtractionRequest();
      const raw = JSON.parse(extractedJson.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1")) as unknown;
      const result = verifyAndBuildExtractedDevice(req, raw);
      if (result.warnings.length) setNotice(result.warnings.join("；"));
      onPreviewDevice(result.device);
    } catch (cause) {
      setError(cause instanceof SyntaxError ? "提取结果 JSON 格式有误，请核对后重试。" : message(cause));
    }
  }

  async function generateWithAi() {
    setAttemptedSubmit(true);
    const controller = start("ai");
    try {
      if (selectedModel) {
        const result = await aiClient.twinAi.extractForModel.mutate(buildExtractionRequest(), { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (result.warnings.length) setNotice(result.warnings.join("；"));
        onPreviewDevice(parseDevicePackage(result.device));
      } else {
        const result = await aiClient.twinAi.generate.mutate(source, { signal: controller.signal });
        if (!controller.signal.aborted) onPreviewDevice(parseDevicePackage(result.device));
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(message(cause));
    } finally {
      finish(controller);
    }
  }

  async function copyPrompt() {
    invalidate();
    setAttemptedSubmit(true);
    let prompt: string;
    try {
      prompt = selectedModel ? modelExtractionPrompt(buildExtractionRequest()) : deviceExtractionPrompt(source);
    } catch (cause) {
      setError(message(cause));
      return;
    }
    const controller = new AbortController();
    task.current = controller;
    try {
      if (!navigator.clipboard) throw new Error("clipboard");
      await navigator.clipboard.writeText(prompt);
      if (!controller.signal.aborted) {
        setNotice(selectedModel
          ? "已复制按目标模型生成的提取提示词。把 AI 返回的 JSON 贴入下方校验框即可核对并生成设备包。"
          : "已复制提示词和当前资料。将模型返回的 JSON 贴入“导入设备包”即可核对。");
      }
    } catch {
      if (!controller.signal.aborted) setManualPrompt(prompt);
    } finally {
      finish(controller);
    }
  }

  const filledMetaCount = sourceFields.filter(f => source[f.key].trim().length > 0).length;
  const urlValid = isValidHttpUrl(source.url);
  const showInlineValidation = attemptedSubmit || source.text.trim().length > 0;

  const stepStates = useMemo(() => {
    if (mode === "source") {
      const s1 = source.text.trim().length > 0;
      const s2 = filledMetaCount === sourceFields.length && urlValid;
      const s3 = s1 && s2 && (!selectedModel || (extractedPreview?.ok ?? false));
      return [
        { num: "01", title: "选定来源或部件", detail: s1 ? `已载入 ${source.text.trim().length} 字规格原文` : "粘贴手册原文、读链接或试示例", done: s1, active: !s1 },
        { num: "02", title: "核对身份与物理规格", detail: s2 ? `${source.manufacturer} · ${source.model}` : `已填 ${filledMetaCount}/${sourceFields.length} 项身份字段`, done: s2, active: s1 && !s2 },
        { num: "03", title: "预览并安装到本机库", detail: selectedModel ? "绑定行为模型并校验参数" : "生成草案，确认后写入设备库", done: false, active: s1 && s2 && s3 || (s1 && s2) },
      ];
    }
    if (mode === "motor") {
      const ready = motorKitPreview?.ready ?? false;
      return [
        { num: "01", title: "选定来源或部件", detail: ready ? "选择定子、转子与一对轴承修订" : "先导入电机部件库或选择零件", done: ready, active: !ready },
        { num: "02", title: "核对身份与物理规格", detail: "查看派生转矩常数、电阻、惯量与配合接口", done: false, active: ready },
        { num: "03", title: "预览并安装到本机库", detail: "核对组装电机并安装到当前工程", done: false, active: false },
      ];
    }
    if (mode === "leaf") {
      return [
        { num: "01", title: "选定来源或部件", detail: "选择参数化三维基本件或清单最小件", done: true, active: false },
        { num: "02", title: "核对身份与物理规格", detail: "设置几何外形、尺寸与额定值", done: false, active: true },
        { num: "03", title: "预览并安装到本机库", detail: "核对最小件草案并写入设备库", done: false, active: false },
      ];
    }
    const jsonOk = packageJsonPreview?.ok ?? false;
    return [
      { num: "01", title: "选定来源或部件", detail: json.trim() ? "已填入设备包 JSON" : "选择本地 JSON 文件或直接粘贴", done: Boolean(json.trim()), active: !json.trim() },
      { num: "02", title: "核对身份与物理规格", detail: jsonOk ? `${packageJsonPreview?.model || "已解析对象"}` : "实时检查 JSON 语法与结构", done: jsonOk, active: Boolean(json.trim()) && !jsonOk },
      { num: "03", title: "预览并安装到本机库", detail: "打开核对弹窗确认后安装", done: false, active: jsonOk },
    ];
  }, [mode, source, filledMetaCount, urlValid, selectedModel, extractedPreview, motorKitPreview, json, packageJsonPreview]);

  return (
    <section className="min-w-0 space-y-4" aria-labelledby="twin-add-heading">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 id="twin-add-heading" className="display-title text-2xl font-semibold sm:text-3xl">创建设备</h1>
          <p className="mt-1 text-xs text-muted-foreground">按工程证据建立可复用的设备包，所有草案须经核对确认才会写入本机设备库。</p>
        </div>
        <div role="group" aria-label="创建设备方式" className="grid w-full grid-cols-2 gap-1 rounded-xl border bg-card p-1 sm:flex sm:w-auto [&_button]:h-9 [&_button]:text-[13px] [&_button[aria-pressed=true]]:bg-primary/10 [&_button[aria-pressed=true]]:text-primary">
          <Button size="sm" variant={mode === "source" ? "secondary" : "ghost"} aria-pressed={mode === "source"} onClick={() => switchMode("source")}><BookOpen />从资料提取</Button>
          <Button size="sm" variant={mode === "package" ? "secondary" : "ghost"} aria-pressed={mode === "package"} onClick={() => switchMode("package")}><FileJson />导入设备包</Button>
          <Button size="sm" variant={mode === "leaf" ? "secondary" : "ghost"} aria-pressed={mode === "leaf"} onClick={() => switchMode("leaf")}><Box />创建最小件</Button>
          <Button size="sm" variant={mode === "motor" ? "secondary" : "ghost"} aria-pressed={mode === "motor"} onClick={() => switchMode("motor")}><Cpu />零件组装电机</Button>
        </div>
      </header>

      <ol aria-label="创建设备流程引导" className="grid gap-2 sm:grid-cols-3">
        {stepStates.map(step => (
          <li
            key={step.num}
            className={`flex min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs transition-colors ${
              step.done
                ? "border-emerald-500/35 bg-emerald-500/[0.06]"
                : step.active
                  ? "border-primary/40 bg-primary/[0.06]"
                  : "border-border/80 bg-card/60"
            }`}
          >
            <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full font-mono text-[11px] font-semibold ${
              step.done
                ? "bg-emerald-500/20 text-emerald-300"
                : step.active
                  ? "bg-primary/20 text-primary"
                  : "bg-secondary text-muted-foreground"
            }`}>
              {step.done ? <Check size={12} /> : step.num}
            </span>
            <div className="min-w-0">
              <p className="font-medium text-foreground">{step.title}</p>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={step.detail}>{step.detail}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className={mode === "source" ? "space-y-4" : "surface min-w-0 space-y-4 p-4 sm:p-6"}>
        {mode === "source" ? <>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <section className="surface flex min-w-0 flex-col gap-4 p-4 sm:p-6">
              <h2 className="flex items-center gap-3 text-lg font-semibold"><span className="mono text-sm text-primary">01</span>提供设备资料</h2>
              <p className="text-[13px] leading-5 text-muted-foreground">粘贴规格表或打开资料文件，也可以先试一份示例。</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => {
                  invalidate();
                  const panaUrl = "https://industry.panasonic.com/global/en/products/motor/fa-motor/ac-servo/number/msmf012l1t1";
                  const panaText = [
                    "MSMF012L1T1 — MINAS A6 Series AC Servo Motor",
                    "Rated output: 100 W",
                    "Rated torque: 0.32 N·m",
                    "Momentary Max. peak torque: 0.95 N·m",
                    "Rated rotational speed: 3000 r/min",
                    "Max. rotational speed: 6000 r/min",
                    "Inertia of rotor: 0.051 ×10⁻⁴ kg·m²",
                    "Rated current: 1.1 A (rms)",
                  ].join("\n");
                  setSource({
                    manufacturer: "Panasonic Industry",
                    model: "MSMF012L1T1",
                    revision: "A6-1.0",
                    title: "MSMF012L1T1 — Spec Detail (MINAS A6)",
                    url: panaUrl,
                    locator: "Spec Detail 表",
                    text: panaText,
                  });
                  textOrigin.current = { url: panaUrl, text: panaText };
                  autofilled.current = new Set(metadataKeys);
                  setTargetModelKey("Gouyuan.RatedTorqueMotor@1.0.0");
                  setExtractedJson(JSON.stringify({
                    fields: {
                      ratedPowerW: { status: "confirmed", value: 100, rawUnit: "W", tableLocation: "Spec Detail", excerpt: "Rated output: 100 W" },
                      ratedTorqueNm: { status: "confirmed", value: 0.32, rawUnit: "N·m", tableLocation: "Spec Detail", excerpt: "Rated torque: 0.32 N·m" },
                      peakTorqueNm: { status: "confirmed", value: 0.95, rawUnit: "N·m", tableLocation: "Spec Detail", excerpt: "Momentary Max. peak torque: 0.95 N·m" },
                      ratedSpeedRpm: { status: "confirmed", value: 3000, rawUnit: "r/min", tableLocation: "Spec Detail", excerpt: "Rated rotational speed: 3000 r/min" },
                      maxSpeedRpm: { status: "confirmed", value: 6000, rawUnit: "r/min", tableLocation: "Spec Detail", excerpt: "Max. rotational speed: 6000 r/min" },
                      rotorInertiaKgM2: { status: "confirmed", value: 0.051, rawUnit: "10^-4 kg.m2", tableLocation: "Spec Detail", excerpt: "Inertia of rotor: 0.051 ×10⁻⁴ kg·m²" },
                      motorRatedCurrentA: { status: "confirmed", value: 1.1, rawUnit: "A (rms)", tableLocation: "Spec Detail", excerpt: "Rated current: 1.1 A (rms)" },
                    },
                  }, null, 2));
                  setNotice("已填入松下 MSMF012L1T1 资料与提取结果，可以校验并核对草案。");
                }}><Sparkles />松下电机示例</Button>
                <Button variant="outline" size="sm" onClick={() => {
                  invalidate();
                  setSource({ ...inovanceSource });
                  textOrigin.current = { url: inovanceSource.url, text: inovanceSource.text };
                  autofilled.current = new Set(metadataKeys);
                  setTargetModelKey("auto");
                  setExtractedJson("");
                  setNotice("已填入汇川 GL10-1600END 的示例规格摘录。");
                }}><BookOpen />汇川输入模块示例</Button>
              </div>
              <div>
                <label className="field-label" htmlFor="twin-source-url">
                  <span>制造商资料链接</span>
                  {!urlValid && <span className="text-[11px] font-normal text-amber-300">请使用 http:// 或 https:// 链接</span>}
                </label>
                <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                  <Input id="twin-source-url" type="url" className={`min-w-0 flex-1 basis-52 ${!urlValid ? "border-amber-500/60" : ""}`} placeholder="https://…" value={source.url} onChange={(event) => updateSource("url", event.target.value)} />
                  {!IS_PAGES && <Button variant="outline" disabled={!source.url.trim() || !urlValid || busy !== null} onClick={() => void readOfficialSource()}>
                    {busy === "url" ? <Loader2 className="animate-spin" /> : <Link2 />}读取官方资料
                  </Button>}
                </div>
                {!IS_PAGES && <input ref={continuePdfFile} type="file" accept=".pdf,application/pdf" className="hidden" aria-label="上传本地 PDF 继续提取" onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void continueWithLocalPdf(file);
                }} />}
                {gateHint && <div role="alert" className="mt-2 space-y-2 rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-xs">
                  <p className="leading-5 text-amber-200">{gateHint}</p>
                  {!IS_PAGES && <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => continuePdfFile.current?.click()}>
                    {busy === "pdf" ? <Loader2 className="animate-spin" /> : <FileUp />}上传本地 PDF 继续当前提取
                  </Button>}
                </div>}
                {artifact && <p className="mt-1.5 text-xs text-primary">
                  资料工件已就绪：{artifact.format.toUpperCase()} · {artifact.pageCount} 页{artifact.documentVersion ? ` · ${artifact.documentVersion}` : ""} · SHA-256 {artifact.sha256.slice(0, 12)}…
                </p>}
                <p className="mt-1.5 text-xs leading-5 text-muted-foreground">使用本地资料时，链接可留空。</p>
              </div>
              <div className="flex flex-1 flex-col">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-medium" htmlFor="twin-source-text">
                    规格原文
                    {source.text.trim().length > 0 && <span className="mono ml-2 font-normal text-muted-foreground">{source.text.trim().length} 字</span>}
                  </label>
                  <input ref={sourceFile} type="file" className="hidden" accept={IS_PAGES ? ".txt,.md,.markdown,text/plain,text/markdown" : ".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown"} aria-label="厂商资料文件" onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) { invalidate(); onImportFile(file, "manual"); }
                  }} />
                  <Button size="sm" variant="ghost" onClick={() => sourceFile.current?.click()}><FileUp />{IS_PAGES ? "打开 TXT / MD" : "上传 PDF / TXT / MD"}</Button>
                </div>
                <Textarea id="twin-source-text" className={`min-h-36 flex-1 resize-y bg-background/65 p-3 text-[13px] leading-6 ${attemptedSubmit && !source.text.trim() ? "border-amber-500/60" : ""}`} value={source.text} placeholder="粘贴中文或英文规格，保留数值、单位和比较符号。" onChange={(event) => {
                  if ((event.nativeEvent as InputEvent).inputType === "insertFromPaste") {
                    invalidate();
                    suggestFromText(event.target.value);
                  } else {
                    updateSource("text", event.target.value);
                  }
                }} onBlur={() => suggestFromText(source.text)} />
                {attemptedSubmit && !source.text.trim() && (
                  <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-300"><AlertCircle size={12} />请粘贴设备规格原文或上传手册文件。</p>
                )}
              </div>
            </section>

            <section className="surface min-w-0 space-y-4 p-4 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-3 text-lg font-semibold"><span className="mono text-sm text-primary">02</span>核对型号与来源</h2>
                <span className={`status-pill ${filledMetaCount === sourceFields.length ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300" : "border-border bg-secondary/60 text-muted-foreground"}`}>
                  身份字段 {filledMetaCount}/{sourceFields.length}
                </span>
              </div>
              <div className="grid gap-3 sm:grid-cols-6 [&_input]:bg-background/65">
                {sourceFields.map((field, index) => {
                  const missing = showInlineValidation && !source[field.key].trim();
                  return (
                    <label key={field.key} className={index < 3 ? "sm:col-span-2" : "sm:col-span-3"}>
                      <span className="field-label">
                        <span>{field.label}</span>
                        {missing && <span className="text-[10px] font-normal text-amber-300">待补</span>}
                      </span>
                      <Input
                        className={missing ? "border-amber-500/50" : ""}
                        value={source[field.key]}
                        placeholder={field.hint}
                        onChange={(event) => updateSource(field.key, event.target.value)}
                      />
                    </label>
                  );
                })}
              </div>
              <div className="space-y-3 border-t pt-4 text-xs">
                <h2 className="flex items-center gap-3 text-lg font-semibold"><span className="mono text-sm text-primary">03</span>选择行为模型</h2>
                <label className="block"><span className="sr-only">目标行为模型</span>
                  <select aria-label="目标行为模型" className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs" value={targetModelKey} onChange={(event) => {
                    invalidate();
                    setTargetModelKey(event.target.value);
                  }}>
                    <option value="auto">通用信号与安装点 · 本地提取</option>
                    {componentModels.map((model) => (
                      <option key={modelKey(model)} value={modelKey(model)}>
                        {model.label}（{model.id} @ {model.version}）
                      </option>
                    ))}
                  </select>
                </label>

                {!selectedModel ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button disabled={busy !== null} onClick={generate}>生成信号设备草案<ArrowRight /></Button>
                    <Button variant="outline" size="sm" disabled={busy !== null || !source.text.trim()} onClick={() => void copyPrompt()}><Copy />复制提取提示词</Button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <p className="leading-5 text-muted-foreground">
                      对照原文校验提取值与单位，缺少的参数会标为待补充。
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {!IS_PAGES && aiStatus.data?.available && aiStatus.data.authenticated && (
                        <Button disabled={busy !== null || !source.text.trim()} onClick={() => void generateWithAi()}>
                          {busy === "ai" ? <Loader2 className="animate-spin" /> : <Sparkles />}AI 提取参数并绑定模型
                        </Button>
                      )}
                      <Button variant="outline" size="sm" disabled={busy !== null || !source.text.trim()} onClick={() => void copyPrompt()}><Copy />复制提取提示词</Button>
                    </div>
                    <div className="space-y-2 border-t pt-2">
                      <label className="block">
                        <span className="field-label">
                          <span>粘贴 AI 提取结果 JSON</span>
                          {extractedPreview && (
                            <span className={`font-normal ${extractedPreview.ok ? "text-emerald-300" : "text-destructive"}`}>
                              {extractedPreview.ok ? `JSON 有效 · 已确认 ${extractedPreview.confirmed}/${extractedPreview.total} 项` : "JSON 语法有误"}
                            </span>
                          )}
                        </span>
                        <Textarea className="mono h-28 resize-y text-xs" spellCheck={false} value={extractedJson} placeholder='{"fields": { ... }}' onChange={(event) => setExtractedJson(event.target.value)} />
                      </label>
                      {extractedPreview?.ok && extractedPreview.highlights.length > 0 && (
                        <div aria-label="提取物理指标预览" className="surface-inset grid gap-2 p-2.5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(7.5rem, 1fr))" }}>
                          {extractedPreview.highlights.map(item => (
                            <div key={item.label}>
                              <p className="text-[10px] text-muted-foreground">{item.label}</p>
                              <p className="mono mt-0.5 text-xs font-medium text-foreground">{item.value}</p>
                            </div>
                          ))}
                        </div>
                      )}
                      <Button size="sm" variant={!IS_PAGES && aiStatus.data?.available && aiStatus.data.authenticated ? "outline" : "default"} disabled={busy !== null || !extractedJson.trim() || !source.text.trim()} onClick={verifyLocalExtraction}>
                        校验提取结果并生成草案<ArrowRight />
                      </Button>
                    </div>
                  </div>
                )}
                {manualPrompt && (
                  <label className="block"><span className="field-label">请选择并复制提示词</span>
                    <Textarea value={manualPrompt} readOnly onFocus={(event) => event.target.select()} />
                  </label>
                )}
                <p className="leading-5 text-muted-foreground">生成后可预览并导出，确认安装才会写入当前工程。</p>
              </div>
            </section>
          </div>
          {onApplyVision && (
            <details className="rounded-md border bg-background/40 p-3 text-xs">
              <summary className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
                {!IS_PAGES && aiStatus.data?.available && aiStatus.data.authenticated
                  ? "从铭牌或规格表照片识别设备"
                  : "获取铭牌识别提示词，校验外部 AI 的结果"}
              </summary>
              <div className="mt-3 border-t pt-3">
                <VisionIntakePanel workspace={workspace} onApply={onApplyVision} />
              </div>
            </details>
          )}
        </> : mode === "motor" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <h2 className="text-lg font-semibold">零件组装伺服电机</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">选定定子、转子与一对轴承修订，按各部件额定参数自动合成可仿真的伺服电机设备包。</p>
              </div>
              {motorKitPreview && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="status-pill border-border bg-background/60 text-muted-foreground">定子 {motorKitPreview.counts.stator}</span>
                  <span className="status-pill border-border bg-background/60 text-muted-foreground">转子 {motorKitPreview.counts.rotor}</span>
                  <span className="status-pill border-border bg-background/60 text-muted-foreground">轴承 {motorKitPreview.counts.bearing}</span>
                </div>
              )}
            </div>
            {motorKitPreview?.ready && (
              <section aria-label="实时物理派生指标参考" className="rounded-lg border border-primary/25 bg-primary/[0.04] p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-foreground">
                    <Gauge size={14} className="text-primary" />
                    当前配合套件派生指标参考
                  </span>
                  <span className="mono text-[11px] text-muted-foreground">
                    {motorKitPreview.stator.model} + {motorKitPreview.rotor.model} + {motorKitPreview.bearing.model}×2
                  </span>
                </div>
                <dl className="grid gap-2 sm:grid-cols-5">
                  {motorKitPreview.metrics.map(item => (
                    <div key={item.label} className="surface-inset p-2">
                      <dt className="text-[11px] text-muted-foreground">{item.label}</dt>
                      <dd className="mono mt-0.5 text-xs font-medium text-foreground">{item.value}</dd>
                      {item.formula && <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{item.formula}</p>}
                    </div>
                  ))}
                </dl>
              </section>
            )}
            <Suspense fallback={<p role="status">正在打开电机选件表单…</p>}>
              <MotorAssemblyForm key={initialMotorPartKey} workspace={workspace} initialPartKey={initialMotorPartKey}
                submitLabel="核对组装电机" onBuild={device => onPreviewDevice(device)} />
            </Suspense>
          </div>
        ) : mode === "leaf" ? <Suspense fallback={<p role="status">正在打开部件表单…</p>}>
          <LocalLeafForm onCreate={device => onPreviewDevice(device)} submitLabel="核对最小件" />
        </Suspense> : <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">核对已有设备包</h2>
              <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">打开设备包文件或粘贴 JSON，预览通过后即可安装。</p>
            </div>
            <Button variant="outline" disabled={busy !== null} onClick={() => packageFile.current?.click()}><FileUp />选择设备包文件</Button>
          </div>
          <input ref={packageFile} type="file" accept=".json,application/json" className="hidden" aria-label="设备包 JSON 文件" onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) { invalidate(); onImportFile(file); }
          }} />
          <div>
            <label className="field-label" htmlFor="twin-package-json">
              <span>设备包 JSON</span>
              {packageJsonPreview && (
                <span className={`inline-flex items-center gap-1 font-normal ${packageJsonPreview.ok ? "text-emerald-300" : "text-destructive"}`}>
                  {packageJsonPreview.ok
                    ? <><CheckCircle2 size={12} />{[packageJsonPreview.manufacturer, packageJsonPreview.model, packageJsonPreview.revision].filter(Boolean).join(" · ") || "JSON 语法有效"}（{packageJsonPreview.portsCount} 端口 / {packageJsonPreview.rulesCount} 规则）</>
                    : <><AlertCircle size={12} />{packageJsonPreview.error}</>}
                </span>
              )}
            </label>
            <Textarea id="twin-package-json" className="mono h-56 resize-y text-xs" spellCheck={false} value={json} placeholder="粘贴完整设备包 JSON" onChange={(event) => { invalidate(); setJson(event.target.value); }} />
          </div>
          <Button disabled={!json.trim() || busy !== null} onClick={generate}>预览设备包<ArrowRight /></Button>
        </>}
        {busy !== null && <p role="status" className="text-xs text-muted-foreground">{busy === "ai" ? "正在从模型服务读取草案…" : "正在读取资料…"}</p>}
        {error && <div role="alert" className="space-y-2 break-words rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <p>{error}</p>
          {!IS_PAGES && mode === "source" && source.url.trim() && (
            <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => continuePdfFile.current?.click()}>
              <FileUp />上传本地 PDF 继续当前提取
            </Button>
          )}
        </div>}
        {notice && <p role="status" className="break-words text-xs leading-5 text-primary">{notice}</p>}
      </div>
    </section>
  );
}
