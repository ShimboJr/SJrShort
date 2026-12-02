"use client";

import { LayoutDashboard, LogOut, Menu, User } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { signOutAction } from "@/app/signin/actions";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { getMessages } from "@/lib/i18n/messages";

export interface ClientSessionUser {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  role: "user" | "admin";
}

function GoogleTinyMark() {
  return (
    <svg
      className="h-4 w-4 shrink-0"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function getInitials(user: ClientSessionUser): string {
  const source = user.name?.trim() || user.email;
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function SiteHeader() {
  const messages = getMessages();
  const [user, setUser] = useState<ClientSessionUser | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { user?: ClientSessionUser } | null) => {
        if (active && data?.user?.id) {
          setUser(data.user);
        }
      })
      .catch(() => {
        // Stay in signed-out UI on error.
      });
    return () => {
      active = false;
    };
  }, []);

  const navItems = [
    { href: "/#features", label: messages.nav.features },
    { href: "/api-docs", label: messages.nav.api },
    { href: "/report", label: messages.nav.reportAbuse },
  ];

  return (
    <header className="sticky top-0 z-40 h-16 w-full border-b border-border bg-card/85 backdrop-blur-md">
      <div className="mx-auto flex h-full w-full max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <BrandLogo />

        {/* Desktop navigation */}
        <nav
          aria-label="Primary navigation"
          className="hidden items-center gap-1 md:flex"
        >
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="inline-flex h-10 items-center rounded-[8px] px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Right controls */}
        <div className="flex items-center gap-2">
          <ThemeToggle />

          {/* Desktop Auth control */}
          <div className="hidden md:flex">
            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      className="h-11 gap-2 rounded-[8px] border-border bg-card px-2.5 text-sm font-medium text-foreground hover:bg-muted"
                      aria-label="Account menu"
                    />
                  }
                >
                  {user.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={user.image}
                      alt=""
                      className="h-7 w-7 rounded-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">
                      {getInitials(user)}
                    </span>
                  )}
                  <span className="max-w-[120px] truncate">
                    {user.name ?? user.email}
                  </span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="truncate font-normal">
                      <div className="truncate font-medium text-foreground">
                        {user.name ?? "Account"}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {user.email}
                      </div>
                    </DropdownMenuLabel>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    render={
                      <Link
                        href="/dashboard"
                        className="flex w-full items-center gap-2"
                      />
                    }
                  >
                    <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                    <span>{messages.nav.dashboard}</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => {
                      void signOutAction();
                    }}
                  >
                    <LogOut className="h-4 w-4" aria-hidden="true" />
                    <span>{messages.nav.signOut}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Link
                href="/signin"
                className="inline-flex h-10 items-center justify-center gap-2 rounded-[8px] border border-border bg-card px-3.5 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <GoogleTinyMark />
                <span>{messages.nav.signIn}</span>
              </Link>
            )}
          </div>

          {/* Mobile Hamburger Sheet */}
          <div className="flex md:hidden">
            <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
              <SheetTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-11 w-11 rounded-[8px] border-border bg-card"
                    aria-label={messages.nav.openMenu}
                  />
                }
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </SheetTrigger>
              <SheetContent side="right" className="w-[300px] sm:w-[340px]">
                <SheetHeader>
                  <SheetTitle>
                    <BrandLogo href="/" />
                  </SheetTitle>
                </SheetHeader>
                <nav
                  aria-label="Mobile navigation"
                  className="flex flex-col gap-1 px-4"
                >
                  {navItems.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setSheetOpen(false)}
                      className="flex min-h-11 items-center rounded-[8px] px-3 text-base font-medium text-foreground transition-colors hover:bg-muted"
                    >
                      {item.label}
                    </Link>
                  ))}
                </nav>
                <div className="mt-4 border-t border-border px-4 pt-4">
                  {user ? (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center gap-2.5 px-2 py-1">
                        <User
                          className="h-4 w-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span className="truncate text-sm font-medium">
                          {user.name ?? user.email}
                        </span>
                      </div>
                      <Link
                        href="/dashboard"
                        onClick={() => setSheetOpen(false)}
                        className="flex min-h-11 items-center justify-center gap-2 rounded-[8px] bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
                      >
                        <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                        <span>{messages.nav.dashboard}</span>
                      </Link>
                      <form action={signOutAction}>
                        <Button
                          type="submit"
                          variant="outline"
                          className="h-11 w-full gap-2 rounded-[8px]"
                        >
                          <LogOut className="h-4 w-4" aria-hidden="true" />
                          <span>{messages.nav.signOut}</span>
                        </Button>
                      </form>
                    </div>
                  ) : (
                    <Link
                      href="/signin"
                      onClick={() => setSheetOpen(false)}
                      className="flex min-h-11 w-full items-center justify-center gap-2 rounded-[8px] border border-border bg-card px-4 text-sm font-medium text-foreground shadow-xs hover:bg-muted"
                    >
                      <GoogleTinyMark />
                      <span>{messages.nav.signIn}</span>
                    </Link>
                  )}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </div>
    </header>
  );
}

