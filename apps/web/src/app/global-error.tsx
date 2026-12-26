"use client";

import { useEffect } from "react";
import { reloadOnceForIntlContextError } from "@/lib/intl-context-error";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reloadOnceForIntlContextError(error);
  }, [error]);

  return (
    <html lang="en">
      <body className="bg-white text-zinc-950 antialiased">
        <main className="mx-auto max-w-lg px-4 py-16 text-center sm:px-6">
          <h1 className="text-2xl font-bold text-zinc-900">
            This page did not load
          </h1>
          <p className="mt-3 text-zinc-600">
            Something went wrong. Reload to continue.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex rounded-full bg-rose-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-800"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex rounded-full border border-zinc-300 px-5 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50"
            >
              Reload
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
