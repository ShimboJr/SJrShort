"use client";

import {
  BarChart3,
  Code2,
  Command,
  Link2,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  QrCode,
  Search,
  Settings,
  Shield,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { signOutAction } from "@/app/signin/actions";
import { BrandLogo, BrandMark } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { AuthenticatedUser } from "@/lib/auth/guards";
import type { DashboardLinkDto } from "@/lib/links/manage";
import { cn } from "@/lib/utils";
import { DashboardContext } from "./dashboard-context";
import { LinkEditorSheet } from "./link-editor-sheet";
import { QrStudioDialog } from "./qr-studio-dialog";

interface DashboardShellProps {
  user: AuthenticatedUser;
  baseUrl: string;
  children: React.ReactNode;
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  matchExact?: boolean;
}

function getInitials(user: AuthenticatedUser): string {
  const src = user.name?.trim() || user.email;
  const parts = src.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return src.slice(0, 2).toUpperCase();
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    target.isContentEditable
  );
}

export function DashboardShell({
  user,
  baseUrl,
  children,
}: DashboardShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [collapsed, setCollapsed] = useState(false);
  const [globalSearch, setGlobalSearch] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingLink, setEditingLink] = useState<DashboardLinkDto | null>(null);
  const [qrLink, setQrLink] = useState<DashboardLinkDto | null>(null);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");

  const navItems = useMemo<NavItem[]>(() => {
    const items: NavItem[] = [
      { href: "/dashboard", label: "Links", icon: Link2, matchExact: true },
      { href: "/dashboard/import", label: "Import / Export", icon: Upload },
      { href: "/dashboard/qr", label: "QR Codes", icon: QrCode },
      { href: "/dashboard/analytics", label: "Analytics", icon: BarChart3 },
      { href: "/dashboard/developers", label: "Developers", icon: Code2 },
      { href: "/dashboard/settings", label: "Settings", icon: Settings },
    ];
    if (user.role === "admin") {
      items.push({ href: "/admin", label: "Admin", icon: Shield });
    }
    return items;
  }, [user.role]);

  const openCreateSheet = useCallback(() => {
    setEditingLink(null);
    setSheetOpen(true);
  }, []);

  const openEditSheet = useCallback((link: DashboardLinkDto) => {
    setEditingLink(link);
    setSheetOpen(true);
  }, []);

  const openQrStudio = useCallback((link: DashboardLinkDto) => {
    setQrLink(link);
  }, []);

  const focusSearch = useCallback(() => {
    searchInputRef.current?.focus();
  }, []);

  const openCommandPalette = useCallback(() => {
    setCmdQuery("");
    setCmdOpen(true);
  }, []);

  // Global keyboard shortcuts: Cmd/Ctrl-K (command palette), `/` (search), `c` (create link)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdQuery("");
        setCmdOpen((prev) => !prev);
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey || isEditableElement(e.target)) {
        return;
      }

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key.toLowerCase() === "c") {
        e.preventDefault();
        openCreateSheet();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [openCreateSheet]);

  const isNavActive = (item: NavItem) =>
    item.matchExact
      ? pathname === item.href
      : pathname === item.href || pathname.startsWith(`${item.href}/`);

  const commandActions = useMemo(() => {
    const actions = [
      {
        id: "create-link",
        label: "Create link",
        hint: "Shortcut: C",
        icon: Plus,
        onSelect: () => {
          setCmdOpen(false);
          openCreateSheet();
        },
      },
      ...navItems.map((item) => ({
        id: item.href,
        label: `Go to ${item.label}`,
        hint: item.href,
        icon: item.icon,
        onSelect: () => {
          setCmdOpen(false);
          router.push(item.href);
        },
      })),
    ];

    const q = cmdQuery.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q),
    );
  }, [cmdQuery, navItems, openCreateSheet, router]);

  const contextValue = useMemo(
    () => ({
      user,
      baseUrl,
      globalSearch,
      setGlobalSearch,
      focusSearch,
      openCreateSheet,
      openEditSheet,
      openQrStudio,
      openCommandPalette,
    }),
    [
      user,
      baseUrl,
      globalSearch,
      focusSearch,
      openCreateSheet,
      openEditSheet,
      openQrStudio,
      openCommandPalette,
    ],
  );

  return (
    <DashboardContext.Provider value={contextValue}>
      <div className="flex min-h-screen w-full bg-background text-[14px] text-foreground">
        {/* Desktop Sidebar (240px collapsible to 64px icon rail) */}
        <aside
          aria-label="Dashboard sidebar"
          className={cn(
            "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border bg-card transition-[width] duration-200 md:flex",
            collapsed ? "w-16" : "w-[240px]",
          )}
        >
          <div className="flex h-14 items-center justify-between border-b border-border px-3">
            {collapsed ? (
              <Link
                href="/dashboard"
                aria-label="SJr Short dashboard"
                className="mx-auto flex h-10 w-10 items-center justify-center rounded-[8px] transition-transform duration-150 hover:scale-[1.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:scale-100"
              >
                <BrandMark size={32} className="drop-shadow-xs" />
              </Link>
            ) : (
              <BrandLogo href="/dashboard" />
            )}
          </div>

          <nav
            aria-label="Dashboard navigation"
            className="flex flex-1 flex-col gap-1 p-2.5"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item);

              const linkEl = (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-10 items-center gap-3 rounded-[8px] px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    collapsed ? "justify-center px-0" : "",
                    active
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {collapsed ? (
                    <span className="sr-only">{item.label}</span>
                  ) : (
                    <span className="truncate">{item.label}</span>
                  )}
                </Link>
              );

              if (collapsed) {
                return (
                  <Tooltip key={item.href}>
                    <TooltipTrigger render={linkEl} />
                    <TooltipContent side="right">{item.label}</TooltipContent>
                  </Tooltip>
                );
              }
              return linkEl;
            })}
          </nav>

          <div className="border-t border-border p-2.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setCollapsed((prev) => !prev)}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className={cn(
                "h-9 w-full gap-2 rounded-[8px] text-xs text-muted-foreground hover:text-foreground",
                collapsed ? "justify-center px-0" : "justify-start px-2.5",
              )}
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <>
                  <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
                  <span>Collapse</span>
                </>
              )}
            </Button>
          </div>
        </aside>

        {/* Main Content Area */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Bar (56px / h-14) */}
          <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-border bg-card/90 px-4 backdrop-blur-md sm:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <div className="md:hidden">
                <BrandLogo href="/dashboard" />
              </div>

              <div className="relative hidden max-w-md flex-1 sm:block">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={globalSearch}
                  onChange={(e) => {
                    setGlobalSearch(e.target.value);
                    if (
                      pathname !== "/dashboard" &&
                      pathname !== "/dashboard/qr"
                    ) {
                      router.push("/dashboard");
                    }
                  }}
                  placeholder="Search links… (press /)"
                  aria-label="Global link search"
                  className="h-9 w-full rounded-[8px] border border-input bg-background pr-14 pl-9 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <button
                  type="button"
                  onClick={openCommandPalette}
                  aria-label="Open command palette"
                  className="absolute top-1/2 right-2 hidden -translate-y-1/2 items-center gap-0.5 rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground lg:inline-flex"
                >
                  <Command className="h-2.5 w-2.5" aria-hidden="true" />K
                </button>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                onClick={openCreateSheet}
                data-testid="topbar-create-link-btn"
                className="h-10 gap-1.5 rounded-[8px] bg-primary px-3.5 text-sm font-medium text-primary-foreground shadow-xs hover:bg-primary-hover"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Create link</span>
              </Button>

              <ThemeToggle />

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label="User menu"
                      className="h-10 w-10 rounded-full border-border bg-card p-0"
                    />
                  }
                >
                  {user.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={user.image}
                      alt=""
                      className="h-8 w-8 rounded-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">
                      {getInitials(user)}
                    </span>
                  )}
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="font-normal">
                      <p className="truncate text-sm font-medium text-foreground">
                        {user.name ?? "Account"}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {user.email}
                      </p>
                    </DropdownMenuLabel>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    render={
                      <Link
                        href="/dashboard/settings"
                        className="flex w-full items-center gap-2"
                      />
                    }
                  >
                    <Settings className="h-4 w-4" aria-hidden="true" />
                    <span>Settings</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => {
                      void signOutAction();
                    }}
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>Sign out</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          {/* Main scrollable view (extra bottom padding on mobile for tab bar) */}
          <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6 pb-24 sm:px-6 md:pb-10 lg:px-8">
            {children}
          </main>
        </div>

        {/* Mobile Bottom Tab Bar (<md) */}
        <nav
          aria-label="Mobile dashboard navigation"
          className="fixed inset-x-0 bottom-0 z-40 grid h-16 grid-cols-5 border-t border-border bg-card/95 backdrop-blur-md md:hidden"
        >
          {navItems.slice(0, 5).map((item) => {
            const Icon = item.icon;
            const active = isNavActive(item);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors",
                  active
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Command Palette (Cmd/Ctrl-K) */}
        <Dialog open={cmdOpen} onOpenChange={setCmdOpen}>
          <DialogContent className="overflow-hidden rounded-[12px] border border-border bg-card p-0 sm:max-w-md">
            <DialogHeader className="sr-only">
              <DialogTitle>Command palette</DialogTitle>
              <DialogDescription>
                Quick navigation and actions
              </DialogDescription>
            </DialogHeader>
            <div className="border-b border-border p-3">
              <Input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Type a command or page…"
                aria-label="Search commands"
                className="h-10 border-0 bg-transparent px-2 text-sm shadow-none focus-visible:ring-0"
              />
            </div>
            <ul className="max-h-72 overflow-y-auto p-2">
              {commandActions.length === 0 ? (
                <li className="px-3 py-6 text-center text-xs text-muted-foreground">
                  No matching commands.
                </li>
              ) : (
                commandActions.map((action) => {
                  const Icon = action.icon;
                  return (
                    <li key={action.id}>
                      <button
                        type="button"
                        onClick={action.onSelect}
                        className="flex h-10 w-full items-center justify-between rounded-[8px] px-3 text-left text-sm text-foreground transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon
                            className="h-4 w-4 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <span>{action.label}</span>
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {action.hint}
                        </span>
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </DialogContent>
        </Dialog>

        {/* Global Create / Edit Link Sheet */}
        <LinkEditorSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          editingLink={editingLink}
          baseUrl={baseUrl}
        />

        {/* Global QR Studio Dialog */}
        <QrStudioDialog
          link={qrLink}
          open={Boolean(qrLink)}
          onOpenChange={(open) => {
            if (!open) setQrLink(null);
          }}
        />
      </div>
    </DashboardContext.Provider>
  );
}

