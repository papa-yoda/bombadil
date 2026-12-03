import { Button } from "@/components/ui/button";

export default function RequestError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex min-h-28 flex-col items-center justify-center gap-2 px-4 py-4 text-center">
      <p role="alert" className="text-sm font-medium text-destructive">{message}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>Retry</Button>
    </div>
  );
}
