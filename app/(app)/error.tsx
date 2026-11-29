"use client";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export default function AppError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="grid max-w-md gap-3">
      <Alert tone="error" role="alert">
        Something went wrong. Try again.
      </Alert>
      <Button className="w-fit" onClick={reset}>
        Retry
      </Button>
    </div>
  );
}
