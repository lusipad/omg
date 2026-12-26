import { useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  FileJson,
  ImagePlus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Workflow,
} from "lucide-react";
import type { StudioTarget } from "@contracts/studio-navigation";
import { packageKey } from "@contracts/twin-device";
import type { TwinWorkspace } from "@contracts/twin-simulation";
import {
  buildVisionIntakePrompt,
  verifyAndApplyVisionIntake,
  VISION_DEMO_PRESETS,
  type VisionImageInput,
  type VisionIntakeResult,
} from "@contracts/vision-intake";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { IS_PAGES } from "@/const";
import { sha256Hex } from "@/lib/model-files";
import { trpc } from "@/providers/trpc";

export interface VisionIntakePanelProps {
  workspace: TwinWorkspace;
  onApply: (
    nextWorkspace: TwinWorkspace,
    options?: { openTarget?: StudioTarget; message?: string },
  ) => void;
  onBrowseRegistry?: () => void;
}

type UploadedPhoto = VisionImageInput & {
  id: string;
  sizeBytes: number;
};

const MAX_PHOTOS = 4;
const DOWNSCALE_THRESHOLD_BYTES = 900 * 1024;
const MAX_EDGE_PX = 1600;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("无法将图片读取为 Data URL。"));
    };
    reader.onerror = () => reject(new Error("读取图片文件失败。"));
    reader.readAsDataURL(file);
  });
}

async function encodeImageForIntake(
  file: File,
): Promise<{ mimeType: "image/jpeg" | "image/png" | "image/webp"; dataUrl: string }> {
  const mime =
    file.type === "image/png" || file.type === "image/webp" ? file.type : "image/jpeg";
  if (file.size <= DOWNSCALE_THRESHOLD_BYTES) {
    return { mimeType: mime, dataUrl: await readFileAsDataUrl(file) };
  }

  const rawUrl = await readFileAsDataUrl(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("图片解码失败，请确认文件未损坏。"));
    el.src = rawUrl;
  });

  const scale = Math.min(1, MAX_EDGE_PX / Math.max(img.width, img.height, 1));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return { mimeType: mime, dataUrl: rawUrl };
  ctx.drawImage(img, 0, 0, width, height);
  return { mimeType: "image/jpeg", dataUrl: canvas.toDataURL("image/jpeg", 0.85) };
}

export function VisionIntakePanel({ workspace, onApply, onBrowseRegistry }: VisionIntakePanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const trpcUtils = trpc.useUtils();
  const aiStatus = trpc.twinAi.status.useQuery(undefined, {
    enabled: !IS_PAGES,
    retry: false,
    staleTime: 60_000,
  });

  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [userGoal, setUserGoal] = useState("");
  const [busy, setBusy] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [pastedJson, setPastedJson] = useState("");
  const [error, setError] = useState<{ stage: "upload" | "online" | "verify"; message: string } | null>(null);
  const [lastResult, setLastResult] = useState<VisionIntakeResult | null>(null);
  const [dragging, setDragging] = useState(false);

  const serverAiReady = !IS_PAGES && Boolean(aiStatus.data?.available && aiStatus.data?.authenticated);

  // Derive active 3-step progress
  const activeStep: 1 | 2 | 3 = lastResult ? 3 : photos.length > 0 || pastedJson.trim().length > 0 ? 2 : 1;

  async function addFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    setError(null);
    const candidates = Array.from(fileList).filter((f) =>
      /^image\/(?:jpeg|png|webp)$/i.test(f.type) || /\.(?:jpe?g|png|webp)$/i.test(f.name),
    );
    if (!candidates.length) {
      setError({ stage: "upload", message: "请选择或拖入 JPG、PNG 或 WebP 格式的铭牌照片或规格表截图。" });
      return;
    }

    const slotsLeft = MAX_PHOTOS - photos.length;
    if (slotsLeft <= 0) {
      setError({ stage: "upload", message: `单次最多上传 ${MAX_PHOTOS} 张照片，请先移除部分照片再添加。` });
      return;
    }

    const nextBatch: UploadedPhoto[] = [];
    try {
      for (const file of candidates.slice(0, slotsLeft)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const sha256 = await sha256Hex(bytes);
        const encoded = await encodeImageForIntake(file);
        nextBatch.push({
          id: `${file.name}-${sha256.slice(0, 8)}-${Date.now()}`,
          name: file.name,
          mimeType: encoded.mimeType,
          dataUrl: encoded.dataUrl,
          sha256,
          sizeBytes: file.size,
        });
      }
      setPhotos((prev) => [...prev, ...nextBatch]);
    } catch (cause) {
      setError({
        stage: "upload",
        message: cause instanceof Error ? cause.message : "读取照片失败，请确认图片未损坏后重试。",
      });
    }
  }

  async function analyzeOnline() {
    if (!photos.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const raw = await trpcUtils.client.twinAi.analyzePhotos.mutate({
        images: photos.map(({ name, mimeType, dataUrl, sha256 }) => ({
          name,
          mimeType,
          dataUrl,
          sha256,
        })),
        userGoal: userGoal.trim() || undefined,
      });
      const result = verifyAndApplyVisionIntake(workspace, raw, {
        sourceLabel: `照片识别（${photos.map((p) => p.name).join("、")}）`,
      });
      setLastResult(result);
      onApply(result.workspace, {
        message: `已校验并导入 ${result.createdDevices.length} 个器件包${result.createdSystem ? `与系统草图「${result.createdSystem.name}」` : ""}。`,
      });
    } catch (cause) {
      setError({
        stage: "online",
        message:
          cause instanceof Error
            ? cause.message
            : "照片识别失败，请检查网络连接与多模态模型配置，或改用下方离线 JSON 校验导入。",
      });
    } finally {
      setBusy(false);
    }
  }

  async function copyVisionPrompt() {
    setError(null);
    try {
      await navigator.clipboard.writeText(
        buildVisionIntakePrompt({ userGoal: userGoal.trim() || undefined }),
      );
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2200);
    } catch {
      setError({ stage: "verify", message: "复制失败，请检查浏览器剪贴板权限。" });
    }
  }

  function verifyPastedVisionJson() {
    if (!pastedJson.trim()) {
      setError({ stage: "verify", message: "请先粘贴外部看图 AI 返回的 JSON 结果。" });
      return;
    }
    setError(null);
    try {
      const cleaned = pastedJson.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      const parsed = JSON.parse(cleaned) as unknown;
      const result = verifyAndApplyVisionIntake(workspace, parsed, {
        sourceLabel: photos.length ? `视觉导入（${photos.map((p) => p.name).join("、")}）` : "外部视觉 AI 识别导入",
      });
      setLastResult(result);
      onApply(result.workspace, {
        message: `已通过原文逐字防编造校验，导入 ${result.createdDevices.length} 个器件包。`,
      });
    } catch (cause) {
      setError({
        stage: "verify",
        message:
          cause instanceof Error
            ? cause.message
            : "JSON 校验未通过，请确认遵循视觉提示词格式且每个参数均附带照片原文片段。",
      });
    }
  }

  function loadDemoPreset(presetId: string) {
    const preset = VISION_DEMO_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setError(null);
    setUserGoal(preset.title);
    setPastedJson(JSON.stringify(preset.rawOutput, null, 2));
  }

  const steps = [
    { num: 1 as const, title: "选图 / 拍铭牌", desc: "拖入或拍摄 1–4 张铭牌/规格表" },
    { num: 2 as const, title: "解析核对规格", desc: "原文逐字校验，缺项标为待补" },
    { num: 3 as const, title: "入库 / 装机", desc: "生成标准器件包并带入工作台" },
  ];

  return (
    <div className="space-y-3.5 text-xs">
      {/* 3-Step Visual Workflow Indicator */}
      <ol
        aria-label="铭牌视觉入库三步流程"
        className="grid grid-cols-1 gap-2 rounded-xl border border-border/80 bg-background/50 p-2.5 sm:grid-cols-3"
      >
        {steps.map((st) => {
          const isDone = activeStep > st.num || (st.num === 3 && Boolean(lastResult));
          const isCurrent = activeStep === st.num && !isDone;
          return (
            <li
              key={st.num}
              className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-2 transition-colors ${
                isDone
                  ? "border-emerald-500/35 bg-emerald-500/10"
                  : isCurrent
                    ? "border-primary/45 bg-primary/10"
                    : "border-border/60 bg-background/40 opacity-75"
              }`}
            >
              <span
                className={`mono flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                  isDone
                    ? "bg-emerald-500/25 text-emerald-300"
                    : isCurrent
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                }`}
              >
                {isDone ? <Check className="size-3.5" /> : st.num}
              </span>
              <div className="min-w-0">
                <div className="truncate font-semibold text-foreground">{st.title}</div>
                <div className="truncate text-[10.5px] text-muted-foreground">{st.desc}</div>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {serverAiReady
            ? "拖入或拍摄器件铭牌/规格表，AI 将自动提取参数；照片未标出项严格标为「待补全」，绝不编造数值。"
            : "当前未连接服务端在线视觉模型：仍可拖入照片留档对照，复制下方提示词交由任意看图 AI 提取，再粘贴 JSON 本地逐字防编造校验入库。"}
        </p>
        {onBrowseRegistry && (
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onBrowseRegistry}>
            查看可绑定模型清单
          </Button>
        )}
      </div>

      {/* Step 1: Real Drag & Drop Upload Highlight Zone */}
      <div
        role="region"
        aria-label="铭牌照片拖拽上传区"
        className={`relative rounded-xl border-2 border-dashed p-4 transition-all ${
          dragging
            ? "border-primary bg-primary/10 shadow-[0_0_0_3px_hsl(var(--primary)/0.16)]"
            : "border-border/80 bg-background/45 hover:border-primary/45"
        }`}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          if (!dragging) setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void addFiles(e.dataTransfer.files);
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="sr-only"
          aria-label="选择或拍摄设备照片"
          onChange={(e) => {
            void addFiles(e.target.files);
            e.target.value = "";
          }}
        />

        <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
          <div className="flex items-center gap-3 text-left">
            <div
              className={`flex size-10 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                dragging
                  ? "border-primary bg-primary/20 text-primary"
                  : "border-border bg-card text-primary"
              }`}
            >
              <ImagePlus className="size-5" />
            </div>
            <div>
              <div className="font-semibold text-foreground">
                {dragging ? "松开鼠标即可添加铭牌照片" : `拖入铭牌或规格表照片到此处（${photos.length}/${MAX_PHOTOS}）`}
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                支持 JPG / PNG / WebP，大图自动无损压缩至 1600px 以内以便清晰识字
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={photos.length >= MAX_PHOTOS}
              onClick={() => fileInputRef.current?.click()}
            >
              <Camera />
              选择照片 ({photos.length}/{MAX_PHOTOS})
            </Button>
            {photos.length > 0 && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setPhotos([])}>
                <Trash2 />
                清空
              </Button>
            )}
          </div>
        </div>

        {photos.length > 0 && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {photos.map((photo) => (
              <div key={photo.id} className="group relative overflow-hidden rounded-lg border border-border/80 bg-card p-1.5">
                <img
                  src={photo.dataUrl}
                  alt={photo.name}
                  className="h-24 w-full rounded bg-background/80 object-contain"
                />
                <div className="mt-1.5 flex items-center justify-between gap-1 text-[11px]">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground" title={photo.name}>{photo.name}</div>
                    <div className="mono text-[10px] text-muted-foreground">{formatBytes(photo.sizeBytes)}</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`移除 ${photo.name}`}
                    className="shrink-0 rounded border border-transparent px-1.5 py-0.5 text-muted-foreground transition-colors hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => setPhotos((prev) => prev.filter((item) => item.id !== photo.id))}
                  >
                    移除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Step 2: Goal + Online Analyze / Offline Prompt & JSON Verification */}
      <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="space-y-1">
          <span className="field-label">本次建库或装配意图（可选）</span>
          <Input
            className="h-8 text-xs"
            placeholder="例如：松下 400W 伺服电机铭牌，或 X 轴丝杠进给单元"
            value={userGoal}
            onChange={(e) => setUserGoal(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap gap-2">
          {serverAiReady && (
            <Button type="button" size="sm" onClick={() => void analyzeOnline()} disabled={!photos.length || busy}>
              <Upload />
              {busy ? "正在识别铭牌…" : "AI 识别铭牌并校验入库"}
            </Button>
          )}
          <Button type="button" size="sm" variant={serverAiReady ? "outline" : "secondary"} onClick={() => void copyVisionPrompt()}>
            {copiedPrompt ? <Check /> : <Copy />}
            {copiedPrompt ? "已复制提示词" : "复制铭牌提取提示词"}
          </Button>
        </div>
      </div>

      <div className="space-y-2 rounded-xl border border-border/80 bg-background/50 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-foreground">
            {serverAiReady ? "离线备选：粘贴外部看图 AI 返回的 JSON 进行防编造校验" : "步骤 ② 粘贴外部看图 AI 返回的严格 JSON（本地逐字校验）"}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] text-muted-foreground">试用示例：</span>
            {VISION_DEMO_PRESETS.slice(0, 2).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => loadDemoPreset(preset.id)}
                className="inline-flex items-center gap-1 rounded border border-border bg-card px-2 py-0.5 text-[10.5px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-primary"
              >
                <Sparkles className="size-3" />
                {preset.id === "nameplate-panasonic" ? "松下电机铭牌" : "接线行程草图"}
              </button>
            ))}
          </div>
        </div>
        <Textarea
          className="mono min-h-24 text-xs"
          placeholder='粘贴包含 "sceneKind"、"transcribedText"、"devices" 的严格 JSON…'
          value={pastedJson}
          onChange={(e) => setPastedJson(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={!pastedJson.trim()} onClick={verifyPastedVisionJson}>
            <FileJson />
            校验并导入结构化 JSON
          </Button>
          {pastedJson.trim() && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setPastedJson("");
                setError(null);
              }}
            >
              清空 JSON
            </Button>
          )}
        </div>
      </div>

      {/* Categorized Error & One-Click Recovery Card */}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-2.5 rounded-xl border border-destructive/45 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <div className="space-y-0.5">
              <div className="font-semibold">
                {error.stage === "upload"
                  ? "图片读取未通过"
                  : error.stage === "online"
                    ? "在线多模态识别失败"
                    : "防编造结构化校验未通过"}
              </div>
              <p className="leading-relaxed text-destructive/90">{error.message}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {error.stage === "online" && photos.length > 0 && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 border-destructive/40 px-2.5 text-[11px]"
                onClick={() => void analyzeOnline()}
              >
                <RefreshCw className="size-3" /> 重试识别
              </Button>
            )}
            {error.stage === "verify" && pastedJson.trim() && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 border-destructive/40 px-2.5 text-[11px]"
                onClick={verifyPastedVisionJson}
              >
                <RefreshCw className="size-3" /> 重新校验
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Step 3: Verification Result & Next Action */}
      {lastResult && (
        <div role="status" className="space-y-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/[0.06] p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium text-foreground">
              <CheckCircle2 className="size-4 text-emerald-400" />
              <span>
                照片识别校验通过：已入库 {lastResult.createdDevices.length} 个器件包
                {lastResult.createdSystem ? `，已生成系统草图「${lastResult.createdSystem.name}」` : ""}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {lastResult.createdSystem ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    onApply(lastResult.workspace, {
                      openTarget: `system:${lastResult.createdSystem!.id}`,
                    })
                  }
                >
                  <Workflow />
                  打开闭环工作台补全待填项并仿真
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    onApply(lastResult.workspace, {
                      openTarget: "system-new",
                    })
                  }
                >
                  <Workflow />
                  带入装配与仿真工作台
                </Button>
              )}
            </div>
          </div>

          {lastResult.createdDevices.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {lastResult.createdDevices.map((pkg) => (
                <span key={packageKey(pkg)} className="rounded-md border border-emerald-500/30 bg-background/80 px-2 py-0.5 text-[11px] text-foreground">
                  {pkg.manufacturer} · {pkg.model}
                </span>
              ))}
            </div>
          )}

          {lastResult.pendingItems.length > 0 && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-amber-200">
              <div className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="size-3.5 text-amber-400" />
                <span>检测到 {lastResult.pendingItems.length} 项照片未写出参数（未编造，需补全）：</span>
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px]">
                {lastResult.pendingItems.map((item, idx) => (
                  <li key={`${item.packageKey}-${item.parameterKey}-${idx}`}>
                    <strong>{item.deviceLabel}</strong> — {item.label}（单位：{item.unit}）：{item.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {lastResult.unmodeledRequests.length > 0 && (
            <div className="rounded-lg border bg-background/70 px-2.5 py-1.5 text-[11px] text-muted-foreground">
              <span className="font-medium text-foreground">暂未纳入可执行行为模型族的部件：</span>
              {lastResult.unmodeledRequests.map((u) => `${u.deviceLabel}（${u.reason}）`).join("；")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
