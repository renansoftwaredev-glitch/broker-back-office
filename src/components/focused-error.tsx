"use client";

import { useEffect, useRef } from "react";
import { FormError } from "@/components/text-field";

// A form-level error that takes focus once React has put it on the page, so focus stays in the form after a refusal (useEffect, never
// requestAnimationFrame: the Task 24 race). Field errors are focused by useSubmit itself. Its own client file: text-field.tsx is also
// imported by server components, which cannot import hooks.
export function FocusedError({ id, message }: { id: string; message: string | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (message) ref.current?.focus();
  }, [message]);
  return (
    <div ref={ref} tabIndex={-1}>
      <FormError id={id} message={message} />
    </div>
  );
}
