"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { AuthenticatedBlobImage } from "@/components/AuthenticatedBlobImage";

type OfficerPhotoPreviewProps = {
  token: string;
  path: string;
  alt: string;
  fetchBlob: (token: string, path: string) => Promise<Blob>;
};

export function OfficerPhotoPreview({
  token,
  path,
  alt,
  fetchBlob,
}: OfficerPhotoPreviewProps) {
  const t = useTranslations("verification");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mb-3 block w-full overflow-hidden rounded-lg border border-zinc-200 bg-zinc-100 text-left"
      >
        <AuthenticatedBlobImage
          token={token}
          path={path}
          alt={alt}
          fetchBlob={fetchBlob}
          className="mx-auto max-h-80 w-full object-contain"
        />
        <span className="block px-3 py-1.5 text-xs font-medium text-zinc-600">
          {t("viewFullPhoto")}
        </span>
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-zinc-950/95"
          role="dialog"
          aria-modal="true"
          aria-label={alt}
        >
          <div className="flex items-center justify-between px-4 py-3 text-white">
            <p className="text-sm font-medium">{alt}</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-full bg-white/10 px-3 py-1.5 text-sm font-semibold hover:bg-white/20"
            >
              {t("closeFullPhoto")}
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-6">
            <AuthenticatedBlobImage
              token={token}
              path={path}
              alt={alt}
              fetchBlob={fetchBlob}
              className="max-h-[min(85vh,900px)] max-w-[min(94vw,960px)] object-contain"
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
