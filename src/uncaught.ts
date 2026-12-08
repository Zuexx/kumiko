export type Uncaught = Pick<ErrorEvent, "message" | "error"> | Pick<PromiseRejectionEvent, "reason">;

function describeError(error: Error): string {
  const head = `${error.name}: ${error.message}`;
  if (error.stack === undefined || error.stack === "") return head;
  return error.stack.startsWith(head) ? error.stack : `${head}\n${error.stack}`;
}

function describeValue(value: unknown): string {
  if (value instanceof Error) return describeError(value);
  if (typeof value === "object" && value !== null) return `[${value.constructor?.name ?? "Object"} not logged]`;
  return String(value);
}

export function describeUncaught(event: Uncaught): string {
  if ("reason" in event) return `Unhandled rejection: ${describeValue(event.reason)}`;
  const error: unknown = event.error;
  return `Uncaught error: ${error instanceof Error ? describeError(error) : event.message}`;
}
