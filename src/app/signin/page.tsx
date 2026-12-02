import { AlertCircle, Link2 } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { GoogleSignInButton } from "@/components/auth/google-sign-in-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { auth } from "@/lib/auth/auth";
import { sanitizeCallbackUrl } from "@/lib/auth/policy";

interface SignInPageProps {
  searchParams: Promise<{
    callbackUrl?: string | string[];
    error?: string | string[];
  }>;
}

const ERROR_MESSAGES: Record<string, { title: string; detail: string }> = {
  Suspended: {
    title: "Account suspended",
    detail:
      "Your account has been suspended and cannot sign in. If you believe this is a mistake, please contact support.",
  },
  AccountDeleted: {
    title: "Account unavailable",
    detail: "This account is no longer active.",
  },
  AccessDenied: {
    title: "Sign-in denied",
    detail: "Access was denied during Google sign-in. Please try again.",
  },
  OAuthAccountNotLinked: {
    title: "Account already exists",
    detail:
      "This email is already associated with another sign-in method.",
  },
  Default: {
    title: "Unable to sign in",
    detail: "Something went wrong during sign-in. Please try again.",
  },
};

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const params = await searchParams;
  const callbackUrl = sanitizeCallbackUrl(firstParam(params.callbackUrl), "/dashboard");
  const errorCode = firstParam(params.error);

  const session = await auth();
  if (session?.user?.id && !errorCode) {
    redirect(callbackUrl);
  }

  const errorInfo = errorCode
    ? (ERROR_MESSAGES[errorCode] ?? ERROR_MESSAGES.Default)
    : null;

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="border-b border-border bg-card/80 backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-[1200px] items-center justify-between px-4 py-3 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-primary text-primary-foreground">
              <Link2 className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-lg font-semibold tracking-tight">
              SJR Short
            </span>
          </Link>
          <ThemeToggle />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1200px] flex-1 items-center justify-center px-4 py-12 sm:px-6 lg:px-8">
        <div className="w-full max-w-md rounded-[12px] border border-border bg-card p-6 shadow-xs sm:p-8">
          <div className="text-center">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Sign in to SJR Short
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Save your links, create custom aliases, and view analytics. No
              passwords required.
            </p>
          </div>

          {errorInfo ? (
            <div
              role="alert"
              className="mt-6 flex items-start gap-3 rounded-[8px] border border-destructive/40 bg-destructive/10 p-3.5 text-sm text-foreground"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
                aria-hidden="true"
              />
              <div>
                <p className="font-medium text-destructive">{errorInfo.title}</p>
                <p className="mt-0.5 text-muted-foreground">
                  {errorInfo.detail}
                </p>
              </div>
            </div>
          ) : null}

          <div className="mt-6">
            <GoogleSignInButton callbackUrl={callbackUrl} />
          </div>

          <p className="mt-6 text-center text-xs text-muted-foreground">
            Shortening links without an account is always free on the{" "}
            <Link
              href="/"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              home page
            </Link>
            .
          </p>
        </div>
      </main>
    </div>
  );
}

