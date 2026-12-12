import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router";
import {
  Boxes,
  ChevronDown,
  ClipboardCheck,
  CircuitBoard,
  FolderKanban,
  LogOut,
  Menu,
  PackageSearch,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { RELEASE_MANIFEST } from "@contracts/release-manifest";

const navItems = [
  { path: "/", label: "客户项目", icon: FolderKanban },
  { path: "/modules", label: "通用模块库", icon: Boxes },
  { path: "/components", label: "部件与来源", icon: PackageSearch },
  { path: "/twin", label: "设备仿真工作台", icon: CircuitBoard },
  { path: "/validation", label: "验证中心", icon: ClipboardCheck },
];

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width="32" height="32" />
      <span className="text-xl font-bold">构元</span>
      <span className="border-l pl-2.5 text-[13px] text-muted-foreground">工程平台</span>
    </div>
  );
}

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const current = pathname.startsWith("/projects/") ? "/" : pathname;
  return (
    <nav aria-label="工程导航" className="mt-8 space-y-1">
      <div className="mb-3 px-3 text-xs font-medium text-muted-foreground">工作空间</div>
      {navItems.map((item) => (
        <Link
          key={item.path}
          to={item.path}
          onClick={onNavigate}
          aria-current={current === item.path ? "page" : undefined}
          className="flex h-11 items-center gap-3 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground aria-[current=page]:bg-primary/10 aria-[current=page]:font-semibold aria-[current=page]:text-primary"
        >
          <item.icon className="size-[18px]" strokeWidth={1.8} />
          <span>{item.label}</span>
        </Link>
      ))}
    </nav>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { user, logout } = useAuth();
  return (
    <div className="thin-scrollbar flex h-full flex-col overflow-y-auto px-4 py-5">
      <div className="px-2"><Brand /></div>
      <Navigation onNavigate={onNavigate} />
      <div className="mt-auto space-y-3 pt-8">
        <div className="border-b px-2 pb-4">
          <div className="flex items-center gap-2 text-xs font-medium"><span className="size-1.5 rounded-full bg-emerald-400" />工作区已连接</div>
          <p className="mt-2 text-[11px] leading-5 text-muted-foreground">客户试点自动配置版，支持工程初算与来源追溯。制造前须完成工程复核。</p>
          <p className="mono mt-2 text-[11px] text-muted-foreground">{RELEASE_MANIFEST.release}</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left transition-colors hover:bg-accent/60">
              <div className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-sm font-medium text-foreground">{user?.name?.slice(0, 1) ?? "用"}</div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium">{user?.name ?? "当前用户"}</div>
                <div className="mt-0.5 truncate text-[10px] text-muted-foreground">{user?.email ?? "已登录工作区"}</div>
              </div>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={logout} className="text-destructive focus:text-destructive"><LogOut className="mr-2 h-4 w-4" />退出登录</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

export default function ProductLayout({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useAuth({ redirectOnUnauthenticated: true });
  const [mobileOpen, setMobileOpen] = useState(false);

  if (isLoading) {
    return <div className="flex min-h-screen items-center justify-center"><div className="flex items-center gap-3 text-sm text-muted-foreground"><span className="h-2 w-2 animate-pulse rounded-full bg-primary" />正在恢复工程工作区…</div></div>;
  }
  if (!isAuthenticated) return null;

  return (
    <div className="min-h-screen bg-background">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-56 border-r bg-card/60 lg:block"><SidebarContent /></aside>
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b bg-background/95 px-4 backdrop-blur lg:hidden">
        <Brand />
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetTrigger asChild><Button variant="outline" size="icon" aria-label="打开导航"><Menu className="h-5 w-5" /></Button></SheetTrigger>
          <SheetContent side="left" aria-describedby={undefined} className="w-[290px] p-0">
            <SheetTitle className="sr-only">工程导航</SheetTitle>
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </SheetContent>
        </Sheet>
      </header>
      <main className="lg:pl-56">{children}</main>
    </div>
  );
}
