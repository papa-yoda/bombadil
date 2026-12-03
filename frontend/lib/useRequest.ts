import { useEffect, useState } from "react";

type RequestResult<T> = { status: "loading" | "error" } | { status: "success"; data: T };

export function useRequest<T>(load: (signal: AbortSignal) => Promise<T>, revision: number) {
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{
    load: typeof load;
    revision: number;
    attempt: number;
    result: RequestResult<T>;
  }>();

  useEffect(() => {
    const controller = new AbortController();
    const settle = (result: RequestResult<T>) => {
      if (!controller.signal.aborted) setSettled({ load, revision, attempt, result });
    };
    load(controller.signal).then(
      (data) => settle({ status: "success", data }),
      () => settle({ status: "error" }),
    );
    return () => controller.abort();
  }, [load, revision, attempt]);

  const result: RequestResult<T> =
    settled?.load === load && settled.revision === revision && settled.attempt === attempt
      ? settled.result
      : { status: "loading" };
  return { result, retry: () => setAttempt((current) => current + 1) };
}
