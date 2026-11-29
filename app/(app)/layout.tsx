"use client";

import { RedirectToSignIn, UserButton } from "@clerk/nextjs";
import { useConvexAuth, useQuery } from "convex/react";
import Link from "next/link";
import type { ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { canAdminister } from "@/convex/lib/policy";

const links = [
  ["/tools", "Tools"],
  ["/listings", "My listings"],
  ["/requests", "My requests"],
  ["/incoming", "Incoming"],
] as const;

export default function AppLayout({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");

  if (isLoading || (isAuthenticated && me === undefined)) {
    return <p className="p-6">Loading…</p>;
  }
  if (!isAuthenticated) return <RedirectToSignIn />;
  if (!me) return <p className="p-6">Setting up your account…</p>;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-6">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <nav className="flex flex-wrap gap-2">
          {links.map(([href, label]) => (
            <Link key={href} className="inline-flex min-h-11 items-center px-2" href={href}>
              {label}
            </Link>
          ))}
          {canAdminister(me).ok ? (
            <Link className="inline-flex min-h-11 items-center px-2" href="/admin">
              Admin
            </Link>
          ) : null}
        </nav>
        <UserButton />
      </header>
      {children}
    </div>
  );
}
