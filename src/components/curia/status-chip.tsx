import { STATUS_LABEL, type Priority, type Status } from "@/domain/model";
import { cn } from "@/lib/utils";

/** Status colours from the design spec; the dot + label means colour is never the only cue. */
const STATUS_STYLE: Record<Status, string> = {
  draft: "bg-white text-[#364152] ring-1 ring-inset ring-[#D5D9E0]",
  submitted: "bg-white text-[#364152] ring-1 ring-inset ring-[#D5D9E0]",
  returned: "bg-[#FEF3C7] text-[#92400E]",
  pending_review: "bg-[#E0F2FE] text-[#075985]",
  needs_info: "bg-[#FEF3C7] text-[#92400E]",
  deferred: "bg-[#EEF0F3] text-[#475569]",
  accepted: "bg-[#DCFCE7] text-[#166534]",
  rejected: "bg-[#FEE2E2] text-[#991B1B]",
  scheduled: "bg-[#EDE9FE] text-[#5B21B6]",
  delivered: "bg-[#CCFBF1] text-[#115E59]",
  withdrawn: "bg-[#EEF0F3] text-[#475569]",
  duplicate: "bg-[#EEF0F3] text-[#475569]",
};

export function StatusChip({ status, className }: { status: Status; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap",
        STATUS_STYLE[status],
        className,
      )}
    >
      <i aria-hidden className="block size-1.5 rounded-full bg-current" />
      {STATUS_LABEL[status]}
    </span>
  );
}

const PRIORITY_STYLE: Record<Priority, string> = {
  P0: "bg-[#FEE4E2] text-[#B42318]",
  P1: "bg-[#FEF0C7] text-[#93370D]",
  P2: "bg-[#EEF2F6] text-[#364152]",
  P3: "bg-white text-[#5B6474] ring-1 ring-inset ring-[#D5D9E0]",
};

export function PriorityBadge({
  priority,
  suggested,
  className,
}: {
  priority: Priority;
  /** Suggested (not yet confirmed by RAT) priorities render dashed. */
  suggested?: boolean;
  className?: string;
}) {
  return (
    <span
      title={suggested ? "建议优先级（待 RAT 确认）" : "RAT 确认的优先级"}
      className={cn(
        "num inline-flex h-5 min-w-[26px] items-center justify-center rounded px-1.5 text-xs font-semibold",
        PRIORITY_STYLE[priority],
        suggested && "opacity-80 outline-1 outline-current outline-dashed",
        className,
      )}
    >
      {priority}
    </span>
  );
}
