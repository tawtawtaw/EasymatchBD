"use client";

import { useEffect, useState } from "react";
import {
  isIntlContextError,
  reloadOnceForIntlContextError,
} from "@/lib/intl-context-error";

export default function LocaleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [bangla, setBangla] = useState(false);

  useEffect(() => {
    setBangla(window.location.pathname.startsWith("/bn"));
    reloadOnceForIntlContextError(error);
  }, [error]);

  const missingContext = isIntlContextError(error);

  return (
    <main className="mx-auto max-w-lg px-4 py-16 text-center sm:px-6">
      <h1 className="text-2xl font-bold text-zinc-900">
        {bangla ? "পাতাটি লোড হয়নি" : "This page did not load"}
      </h1>
      <p className="mt-3 text-zinc-600">
        {missingContext
          ? bangla
            ? "অনুবাদ প্রস্তুত হওয়ার আগে পাতাটি খুলেছে। আবার লোড করুন।"
            : "The page opened before translations were ready. Reload to continue."
          : bangla
            ? "কিছু একটা ভুল হয়েছে। আবার চেষ্টা করুন।"
            : "Something went wrong. Please try again."}
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => reset()}
          className="inline-flex rounded-full bg-rose-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-800"
        >
          {bangla ? "আবার চেষ্টা করুন" : "Try again"}
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex rounded-full border border-zinc-300 px-5 py-2.5 text-sm font-semibold text-zinc-800 hover:bg-zinc-50"
        >
          {bangla ? "রিলোড" : "Reload"}
        </button>
      </div>
    </main>
  );
}
