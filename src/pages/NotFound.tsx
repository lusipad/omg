import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { Link } from "react-router";

export default function NotFound() {
  return (
    <main className="engineering-grid flex min-h-screen flex-col items-center justify-center gap-5 px-5">
      <img src={`${import.meta.env.BASE_URL}favicon.svg`} className="size-12" alt="构元" />
      <h1 className="text-2xl font-semibold"><span className="mono mr-4 text-primary">404</span>找不到这个页面</h1>
      <div className="flex gap-3">
        <Button asChild variant="outline"><Link to="/"><ArrowLeft />返回首页</Link></Button>
        <Button asChild><Link to="/twin">进入造物台</Link></Button>
      </div>
    </main>
  );
}
