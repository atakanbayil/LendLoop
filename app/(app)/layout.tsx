"use client";

import { RedirectToSignIn, UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ErrorAlert } from "@/components/ErrorAlert";
import { api } from "@/convex/_generated/api";
import { canAdminister } from "@/convex/lib/policy";
import { cn } from "@/lib/cn";
import { readError, type Refusal } from "@/lib/errors";

const links = [
  ["/tools", "Tools"],
  ["/listings", "My listings"],
  ["/requests", "My requests"],
  ["/incoming", "Incoming"],
] as const;

function NavLink({ href, label, active }: { href: string; label: string; active: boolean }) {
  return (
    <Link
      className={cn(
        "inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-emerald-800",
        active ? "bg-stone-900 text-white" : "text-stone-800 hover:bg-stone-100",
      )}
      aria-current={active ? "page" : undefined}
      href={href}
    >
      {label}
    </Link>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const pathname = usePathname();
  const ensure = useMutation(api.users.ensure);
  const [setupFailed, setSetupFailed] = useState<Refusal | null>(null);

  // Signed in to Clerk but unknown to Convex: create the row from the session
  // token (ADR-26). Without a webhook (a local Convex) this is the only way in;
  // with one, it is a no-op once the webhook has run. `me` updates by itself.
  useEffect(() => {
    if (me !== null) return;
    ensure({}).catch((error: unknown) => setSetupFailed(readError(error)));
  }, [me, ensure]);

  if (isLoading || (isAuthenticated && me === undefined)) {
    return <p className="p-6 text-stone-700">Loading…</p>;
  }
  if (!isAuthenticated) return <RedirectToSignIn />;
  if (!me) {
    return setupFailed ? (
      <div className="p-6">
        <ErrorAlert refusal={setupFailed} lead="Your account could not be set up." />
      </div>
    ) : (
      <p className="p-6 text-stone-700">Setting up your account…</p>
    );
  }

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <Link className="mr-2 inline-flex min-h-11 items-center text-lg font-semibold text-stone-900" href="/">
              LendLoop
            </Link>
            <nav aria-label="Main" className="flex flex-wrap gap-1">
              {links.map(([href, label]) => (
                <NavLink key={href} href={href} label={label} active={pathname === href} />
              ))}
              {canAdminister(me).ok ? <NavLink href="/admin" label="Admin" active={pathname === "/admin"} /> : null}
            </nav>
          </div>
          <UserButton />
        </div>
      </header>
      <div className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">{children}</div>
    </div>
  );
}
