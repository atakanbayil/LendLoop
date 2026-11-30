"use client";

import { Info } from "lucide-react";
import Image from "next/image";
import { useEffect, useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { ACCEPTED_PHOTO_TYPES, preparePhoto, type PreparedPhoto } from "@/lib/toolPhoto";
import { cn } from "@/lib/cn";

/**
 * Picks a photo, re-encodes it in the browser and shows a preview. The parent
 * uploads it on save. The preview URL is revoked when it is replaced or the
 * picker goes away.
 */
export function PhotoPicker({
  value,
  onChange,
  currentUrl,
  removeCurrent,
  onRemoveCurrentChange,
  disabled,
}: {
  value: PreparedPhoto | null;
  onChange: (next: PreparedPhoto | null) => void;
  /** The listing's saved photo, when editing. */
  currentUrl: string | null;
  removeCurrent: boolean;
  onRemoveCurrentChange: (remove: boolean) => void;
  disabled: boolean;
}) {
  const inputId = useId();
  const hintId = useId();
  const [error, setError] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    if (!value) return;
    return () => URL.revokeObjectURL(value.previewUrl);
  }, [value]);

  const shown = value?.previewUrl ?? (removeCurrent ? null : currentUrl);

  return (
    <div className="grid gap-2 sm:col-span-2">
      <span className="text-sm font-medium text-stone-800">Photo (optional)</span>
      <div className="flex flex-wrap items-start gap-3">
        <div className="relative aspect-[4/3] w-40 shrink-0 overflow-hidden rounded-md bg-stone-100">
          {shown ? <Image src={shown} alt="Photo preview" fill unoptimized className="object-cover" /> : null}
        </div>
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-2">
            <label
              htmlFor={inputId}
              className={cn(buttonVariants({ variant: disabled || preparing ? "disabled" : "secondary" }), "cursor-pointer")}
              aria-disabled={disabled || preparing || undefined}
            >
              {preparing ? "Preparing…" : shown ? "Change photo" : "Choose photo"}
            </label>
            <input
              id={inputId}
              type="file"
              accept={ACCEPTED_PHOTO_TYPES.join(",")}
              className="sr-only"
              aria-describedby={hintId}
              disabled={disabled || preparing}
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                setError(null);
                setPreparing(true);
                const prepared = await preparePhoto(file);
                setPreparing(false);
                if ("error" in prepared) {
                  setError(prepared.error);
                  return;
                }
                onChange(prepared);
                onRemoveCurrentChange(false);
              }}
            />
            {shown ? (
              <Button
                variant="secondary"
                disabled={disabled}
                onClick={() => {
                  onChange(null);
                  if (currentUrl) onRemoveCurrentChange(true);
                }}
              >
                Remove photo
              </Button>
            ) : null}
          </div>
          <p id={hintId} className="flex items-start gap-1.5 text-sm text-stone-700">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
            JPEG, PNG or WebP. Resized to 1600 px; location and camera data are removed.
          </p>
        </div>
      </div>
      {error ? (
        <Alert tone="error" role="alert">
          {error}
        </Alert>
      ) : null}
    </div>
  );
}
