"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useFormAction } from "@/components/curia/use-form-action";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { DECISION_OUTCOMES, PRIORITIES, type DecisionOutcome, type Priority } from "@/domain/model";
import type { ActionType } from "@/domain/workflow";
import { cn } from "@/lib/utils";
import { runTransition, type FormState } from "../actions";

export interface ScheduleOptions {
  releases: { id: string; name: string; releaseDate: string }[];
  devTeams: { id: string; name: string }[];
  current: {
    releaseId: string | null;
    allocations: { devTeamId: string; isPrimary: boolean; effort: number }[];
  };
}

const OUTCOME_LABEL: Record<DecisionOutcome, string> = {
  accepted: "接受",
  needs_info: "待澄清",
  deferred: "暂缓",
  rejected: "拒绝",
  duplicate: "重复",
};

const textareaCls =
  "w-full rounded-lg border border-input bg-card p-3 text-sm leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring";
const inputCls =
  "h-10 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

function useTransitionForm(onDone?: () => void) {
  const { state, pending, onSubmit, formAction } = useFormAction<FormState>(runTransition, {
    ok: true,
  });
  useEffect(() => {
    if (state.ok && state.message) {
      toast.success(state.message);
      onDone?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return { state, pending, onSubmit, formAction };
}

function ErrorLine({ state }: { state: FormState }) {
  return !state.ok && state.message ? (
    <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
      {state.message}
    </p>
  ) : null;
}

/** One-click transitions (no extra input). */
function QuickAction({
  id,
  kind,
  label,
  variant = "default",
}: {
  id: string;
  kind: ActionType;
  label: string;
  variant?: "default" | "outline";
}) {
  const { state, pending, onSubmit, formAction } = useTransitionForm();
  const ref = useRef<HTMLFormElement>(null);
  // Marks the form once React runs, like ActionForm, so tests can wait for it.
  useEffect(() => {
    ref.current?.setAttribute("data-hydrated", "true");
  }, []);
  return (
    <form ref={ref} action={formAction} onSubmit={onSubmit} className="contents">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="kind" value={kind} />
      <Button type="submit" variant={variant} disabled={pending} className="h-10">
        {label}
      </Button>
      {!state.ok && state.message && (
        <span className="text-sm text-destructive">{state.message}</span>
      )}
    </form>
  );
}

/** A transition that needs a reason or more fields, in a dialog. */
function DialogAction({
  id,
  kind,
  label,
  title,
  description,
  variant = "outline",
  children,
}: {
  id: string;
  kind: ActionType;
  label: string;
  title: string;
  description?: string;
  variant?: "default" | "outline" | "destructive";
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { state, pending, onSubmit, formAction } = useTransitionForm(() => setOpen(false));
  const trigger = useRef<HTMLButtonElement>(null);
  // The dialog only opens through React state, so mark the trigger once it
  // runs: tests wait for this before clicking.
  useEffect(() => {
    trigger.current?.setAttribute("data-hydrated", "true");
  }, []);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button ref={trigger} variant={variant} className="h-10">
          {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="kind" value={kind} />
          {children}
          <ErrorLine state={state} />
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? "提交中…" : "确定"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReasonField({
  name = "reason",
  label,
  placeholder,
  required = true,
}: {
  name?: string;
  label: string;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      <span>
        {label}
        {required && <span className="text-destructive"> *</span>}
      </span>
      <textarea name={name} rows={4} className={textareaCls} placeholder={placeholder} />
    </label>
  );
}

function DecideFields({ suggestedPriority }: { suggestedPriority: Priority }) {
  const [outcome, setOutcome] = useState<DecisionOutcome>("accepted");
  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">决议结果 *</legend>
        <div className="flex flex-wrap gap-2">
          {DECISION_OUTCOMES.map((o) => (
            <label
              key={o}
              className={cn(
                "inline-flex h-9 cursor-pointer items-center rounded-lg border border-input px-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                outcome === o && "border-[#AAB5F0] bg-filter-active font-medium text-primary",
              )}
            >
              <input
                type="radio"
                name="outcome"
                value={o}
                checked={outcome === o}
                onChange={() => setOutcome(o)}
                className="sr-only"
              />
              {OUTCOME_LABEL[o]}
            </label>
          ))}
        </div>
      </fieldset>
      <ReasonField label="决议理由（对提交人可见）" placeholder="说明做出该决议的依据" />
      {outcome === "accepted" && (
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          确认优先级 *
          <select name="confirmedPriority" defaultValue={suggestedPriority} className={inputCls}>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
                {p === suggestedPriority ? "（与建议一致）" : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {outcome === "deferred" && (
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          复审日期 *
          <input type="date" name="deferredUntil" className={inputCls} />
          <span className="text-xs font-normal text-muted-foreground">到期后自动回到待评审。</span>
        </label>
      )}
      {outcome === "needs_info" && (
        <ReasonField
          name="infoRequest"
          label="需要提交人补充的内容"
          placeholder="例如：请补充超时策略与会签人数上限"
        />
      )}
      {outcome === "duplicate" && (
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          与之重复的需求编号 *
          <input name="duplicateOfCode" placeholder="CUR-0001" className={inputCls} />
          <span className="text-xs font-normal text-muted-foreground">
            此需求的 +1 与提交人会转到原需求上。
          </span>
        </label>
      )}
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        附带条件与行动项
        <textarea name="conditions" rows={2} className={textareaCls} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        会议
        <input name="meetingLabel" placeholder="例如：第 24 次例会" className={inputCls} />
      </label>
    </>
  );
}

function ScheduleFields({
  options,
  withReason,
}: {
  options: ScheduleOptions;
  withReason: boolean;
}) {
  const current = new Map(options.current.allocations.map((a) => [a.devTeamId, a]));
  const [selected, setSelected] = useState<Set<string>>(new Set(current.keys()));
  const [primary, setPrimary] = useState<string>(
    options.current.allocations.find((a) => a.isPrimary)?.devTeamId ?? "",
  );
  return (
    <>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        发布版本 *
        <select
          name="releaseId"
          defaultValue={options.current.releaseId ?? ""}
          className={inputCls}
        >
          <option value="">请选择</option>
          {options.releases.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} · {r.releaseDate}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">
          开发团队 *
          <span className="ml-2 font-normal text-muted-foreground">
            勾选参与团队，填写工作量（人周），并指定一个主责团队
          </span>
        </legend>
        {options.devTeams.map((t) => {
          const on = selected.has(t.id);
          return (
            <div key={t.id} className="flex items-center gap-3 rounded-lg border px-3 py-2 text-sm">
              <label className="flex flex-1 items-center gap-2">
                <input
                  type="checkbox"
                  name="devTeams"
                  value={t.id}
                  checked={on}
                  onChange={() => {
                    const next = new Set(selected);
                    if (on) next.delete(t.id);
                    else next.add(t.id);
                    setSelected(next);
                    if (!on && !primary) setPrimary(t.id);
                  }}
                  className="size-4 accent-primary"
                />
                {t.name}
              </label>
              <input
                type="number"
                name={`effort:${t.id}`}
                min={0.5}
                step={0.5}
                defaultValue={current.get(t.id)?.effort ?? ""}
                disabled={!on}
                aria-label={`${t.name} 工作量（人周）`}
                placeholder="人周"
                className="h-8 w-20 rounded-md border border-input px-2 text-sm disabled:opacity-40"
              />
              <label className="flex items-center gap-1 text-xs text-muted-foreground">
                <input
                  type="radio"
                  name="primaryTeam"
                  value={t.id}
                  checked={primary === t.id}
                  disabled={!on}
                  onChange={() => setPrimary(t.id)}
                  className="accent-primary"
                />
                主责
              </label>
            </div>
          );
        })}
      </fieldset>
      {withReason && <ReasonField label="调整理由" />}
    </>
  );
}

export function ActionPanel({
  id,
  actions,
  suggestedPriority,
  schedule,
}: {
  id: string;
  actions: ActionType[];
  suggestedPriority: Priority;
  schedule: ScheduleOptions;
}) {
  if (actions.length === 0) return null;
  const has = (a: ActionType) => actions.includes(a);
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="可执行的操作">
      {has("submit") && <QuickAction id={id} kind="submit" label="提交需求" />}
      {has("resubmit") && <QuickAction id={id} kind="resubmit" label="重新提交" />}
      {has("confirm") && <QuickAction id={id} kind="confirm" label="确认，进入待评审" />}
      {has("return") && (
        <DialogAction id={id} kind="return" label="退回补充" title="退回给提交人">
          <ReasonField label="退回理由" placeholder="说明需要补充或修改的内容" />
        </DialogAction>
      )}
      {has("decide") && (
        <DialogAction
          id={id}
          kind="decide"
          label="记录决议"
          variant="default"
          title="记录 RAT 决议"
          description="理由为必填，将写入状态历史并通知提交人。"
        >
          <DecideFields suggestedPriority={suggestedPriority} />
        </DialogAction>
      )}
      {has("supplement") && (
        <DialogAction
          id={id}
          kind="supplement"
          label="提交补充说明"
          variant="default"
          title="补充说明"
          description="补充 RAT 要求的信息后，需求将回到待评审。也可以先编辑需求描述。"
        >
          <ReasonField name="note" label="补充说明" />
        </DialogAction>
      )}
      {has("schedule") && (
        <DialogAction id={id} kind="schedule" label="排期" variant="default" title="排期到版本">
          <ScheduleFields options={schedule} withReason={false} />
        </DialogAction>
      )}
      {has("reschedule") && (
        <DialogAction id={id} kind="reschedule" label="调整排期" title="调整排期">
          <ScheduleFields options={schedule} withReason />
        </DialogAction>
      )}
      {has("unschedule") && (
        <DialogAction
          id={id}
          kind="unschedule"
          label="取消排期"
          title="取消排期"
          description="需求回到已接受（待排期），各团队的 AtomGit 子 Issue 会被关闭。"
        >
          <ReasonField label="取消理由" />
        </DialogAction>
      )}
      {has("resume") && <QuickAction id={id} kind="resume" label="恢复评审" variant="outline" />}
      {has("appeal") && (
        <DialogAction
          id={id}
          kind="appeal"
          label="申诉"
          title="对拒绝决议提出申诉"
          description="每个需求只能申诉一次，申诉后回到待评审。"
        >
          <ReasonField label="申诉理由" />
        </DialogAction>
      )}
      {has("reopen") && (
        <DialogAction id={id} kind="reopen" label="重新打开" title="重新打开已交付的需求">
          <ReasonField label="重新打开理由" />
        </DialogAction>
      )}
      {has("withdraw") && (
        <DialogAction
          id={id}
          kind="withdraw"
          label="撤回"
          title="撤回需求"
          description="撤回后需求关闭，不再进入评审。"
        >
          <ReasonField label="撤回原因" required={false} />
        </DialogAction>
      )}
    </div>
  );
}
