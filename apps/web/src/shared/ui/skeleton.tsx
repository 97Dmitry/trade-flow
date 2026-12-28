import type { ReactNode } from "react";
import { cn } from "@/shared/lib";

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("rounded-md bg-border motion-safe:animate-pulse", className)}
    />
  );
}

export function LoadingRows({ label = "Загружаем…" }: { label?: ReactNode }) {
  return (
    <div role="status" className="flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-4 w-3/5" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-4/5" />
    </div>
  );
}
