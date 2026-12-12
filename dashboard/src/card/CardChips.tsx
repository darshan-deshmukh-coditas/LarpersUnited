// A6: the card panel's chips are clickable. AC-n opens a popover with the criterion's text and
// status, the status chip explains itself in a tooltip, the agent chip jumps to the model calls.
import type { ReactNode } from "react";
import type { CardStatus, Criterion } from "../api";
import { CARD_STATUS_TEXT } from "../ui";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const chipButton =
  "inline-flex cursor-pointer rounded-md focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";

export function CriterionChip({
  id,
  criterion,
  children,
}: {
  id: string;
  /** From the run view's `criteria`; undefined while it loads or when the run has no such id. */
  criterion?: Criterion;
  children: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={chipButton} aria-label={`Acceptance criterion ${id}`}>
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 text-[12.5px]">
        <div className="mb-1.5 flex items-center gap-2">
          <span className="font-semibold">{id}</span>
          {criterion && (
            <span
              className={
                criterion.done
                  ? "rounded bg-emerald-50 px-1.5 py-px text-[11px] text-emerald-700"
                  : "rounded bg-zinc-100 px-1.5 py-px text-[11px] text-zinc-600"
              }
            >
              {criterion.done ? "Met" : "Not met yet"}
            </span>
          )}
        </div>
        {criterion ? (
          <>
            <p className="leading-relaxed">{criterion.text}</p>
            {criterion.reason && <p className="mt-1.5 text-muted-foreground">{criterion.reason}</p>}
            {criterion.cards.length > 0 && (
              <p className="mt-1.5 text-[11.5px] text-muted-foreground">
                Cards: {criterion.cards.join(", ")}
              </p>
            )}
          </>
        ) : (
          <p className="text-muted-foreground">
            This criterion is not in the run's spec (or it is still loading).
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function StatusChip({
  status,
  parkedReason,
  children,
}: {
  status: CardStatus;
  parkedReason?: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className={chipButton} aria-label={`Status: ${CARD_STATUS_TEXT[status].label}`}>
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-72">
        {CARD_STATUS_TEXT[status].help}
        {status === "parked" && parkedReason ? ` Reason: ${parkedReason}` : ""}
      </TooltipContent>
    </Tooltip>
  );
}

export function AgentChip({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={chipButton} onClick={onClick} title="Jump to this agent's model calls">
      {children}
    </button>
  );
}
