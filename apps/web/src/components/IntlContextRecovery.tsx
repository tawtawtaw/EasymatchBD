"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import {
  isIntlContextError,
  reloadOnceForIntlContextError,
} from "@/lib/intl-context-error";

type Props = { children: ReactNode };

type State = { error: Error | null };

/**
 * Layout client components can render before next-intl context is attached
 * during a failed refresh. Catch that throw and reload once instead of
 * leaving the app shell on the runtime error overlay.
 */
export class IntlContextRecovery extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    reloadOnceForIntlContextError(error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!isIntlContextError(error)) throw error;

    return (
      <main className="mx-auto max-w-lg px-4 py-16 text-center sm:px-6">
        <h1 className="text-2xl font-bold text-zinc-900">This page did not load</h1>
        <p className="mt-3 text-zinc-600">
          The page opened before translations were ready. Reload to continue.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-6 inline-flex rounded-full bg-rose-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-rose-800"
        >
          Reload
        </button>
      </main>
    );
  }
}
