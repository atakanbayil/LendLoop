"use client";

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="grid gap-3">
      <p>Something went wrong. Try again.</p>
      <button className="min-h-11 w-fit rounded border border-stone-300 px-4" type="button" onClick={reset}>
        Retry
      </button>
    </div>
  );
}
