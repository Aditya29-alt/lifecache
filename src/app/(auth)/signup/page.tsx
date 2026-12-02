import { Suspense } from "react";
import Link from "next/link";
import { FileSearch } from "lucide-react";
import { AuthForm } from "@/components/auth/auth-form";

interface SignupPageProps {
  searchParams: Promise<{ next?: string; error?: string }>;
}

async function SignupFormContainer({ searchParams }: SignupPageProps) {
  const params = await searchParams;
  return (
    <AuthForm
      mode="signup"
      nextPath={params.next}
      initialError={params.error}
    />
  );
}

export default function SignupPage({ searchParams }: SignupPageProps) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-6 py-12">
      <Link
        href="/"
        className="mb-8 flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground"
      >
        <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <FileSearch className="size-4" />
        </span>
        LifeCache
      </Link>
      <Suspense
        fallback={
          <div className="h-96 w-full max-w-md animate-pulse rounded-xl border border-border bg-muted/40" />
        }
      >
        <SignupFormContainer searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
