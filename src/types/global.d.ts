export {};

declare global {
  interface ModelContextTool {
    name: string;
    description: string;
    inputSchema?: Record<string, unknown>;
    annotations?: Record<string, unknown>;
    execute: (input: Record<string, unknown>) => Promise<unknown> | unknown;
  }

  interface ModelContext {
    registerTool: (
      tool: ModelContextTool,
      options?: {
        signal?: AbortSignal;
        exposedTo?: string[];
      },
    ) => void;
    unregisterTool?: (name: string) => void;
  }

  interface Navigator {
    modelContext?: ModelContext;
  }

  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    gtag?: (...args: any[]) => void;
  }
}
