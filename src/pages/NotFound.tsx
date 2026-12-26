import { ArrowLeft, Blocks, FolderKanban, Library, Package } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="engineering-grid flex min-h-screen flex-col items-center justify-center px-5 py-10">
      <div className="surface w-full max-w-lg space-y-6 p-6 text-center sm:p-8">
        <div className="flex flex-col items-center gap-3">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} className="size-12" alt="构元" />
          <span className="mono rounded-full border border-primary/30 bg-primary/10 px-3 py-0.5 text-xs font-semibold text-primary">
            HTTP 404
          </span>
          <h1 className="display-title text-2xl font-semibold">找不到这个页面</h1>
          <p className="max-w-sm text-xs leading-6 text-muted-foreground">
            链接可能已更新或对象不存在。你可以从下方直接返回客户项目，或进入机械造物台与标准算例库继续工作。
          </p>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <Button asChild variant="outline" className="h-10 justify-start gap-2.5">
            <Link to="/">
              <FolderKanban className="size-4 text-primary" />
              返回客户项目
            </Link>
          </Button>
          <Button asChild className="h-10 justify-start gap-2.5">
            <Link to="/twin">
              <Blocks className="size-4" />
              进入机械造物台
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-10 justify-start gap-2.5">
            <Link to="/twin?view=examples">
              <Library className="size-4 text-primary" />
              浏览标准算例库
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-10 justify-start gap-2.5">
            <Link to="/twin?view=resources">
              <Package className="size-4 text-primary" />
              器件与模型库
            </Link>
          </Button>
        </div>

        <div className="border-t pt-4">
          <Link to="/login" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3.5" />
            返回构元引导入口
          </Link>
        </div>
      </div>
    </main>
  );
}
