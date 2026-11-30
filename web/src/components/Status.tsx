const CLS: Record<string, string> = { Open: "open", Counting: "counting", Disputed: "disputed", Finalized: "final", CouldNotCount: "cnc" };
export const statusLabel = (s: string) => (s === "CouldNotCount" ? "Could not count" : s);

export function StatusSeal({ status }: { status: string }) {
  return <span className={"seal-tag " + (CLS[status] ?? "")}>{statusLabel(status)}</span>;
}
