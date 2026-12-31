declare function fetch(
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>