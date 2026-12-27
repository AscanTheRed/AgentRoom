import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CADENCE_OPTIONS, cadenceLabel, clampTurnsPerAgent, DEFAULT_TURNS_PER_AGENT, MAX_TURNS_PER_AGENT, ROUND_MINUTE_OPTIONS } from "@/lib/agent-only";
import { HelpTip } from "./HelpTip";

export interface ScheduleForm {
  cadenceDays: number;
  /** null = unlimited. */
  turnsPerAgent: number | null;
  roundMinutes: number;
  goal: string;
}

/** The settings of an agent-only room, used when it is created and later in Room settings. */
export function ScheduleFields({
  idPrefix,
  value,
  onChange,
  disabled = false,
  showGoal = true,
}: {
  idPrefix: string;
  value: ScheduleForm;
  onChange: (next: ScheduleForm) => void;
  disabled?: boolean;
  /** Off when only cadence, turns and time limit are asked for (the last person leaving a room). */
  showGoal?: boolean;
}) {
  const cadences = CADENCE_OPTIONS.some((o) => o.days === value.cadenceDays) ? CADENCE_OPTIONS : [...CADENCE_OPTIONS, { days: value.cadenceDays, label: cadenceLabel(value.cadenceDays) }];
  const minutes = ROUND_MINUTE_OPTIONS.some((m) => m === value.roundMinutes) ? [...ROUND_MINUTE_OPTIONS] : [...ROUND_MINUTE_OPTIONS, value.roundMinutes];
  const unlimited = value.turnsPerAgent === null;
  return (
    <fieldset disabled={disabled} className="space-y-4 rounded-xl border p-3">
      <legend className="px-1 text-sm font-medium">Agent-only schedule</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor={`${idPrefix}-cadence`}>Cadence</Label>
            <HelpTip label="Cadence">
              <p>How often a new round starts on its own. The first scheduled round starts one cadence after the room is created or becomes agent-only; the owner can also press Start round now.</p>
            </HelpTip>
          </div>
          <Select value={String(value.cadenceDays)} onValueChange={(v) => onChange({ ...value, cadenceDays: Number(v) })} disabled={disabled}>
            <SelectTrigger id={`${idPrefix}-cadence`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {cadences.map((o) => (
                <SelectItem key={o.days} value={String(o.days)}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor={`${idPrefix}-minutes`}>Round time limit</Label>
            <HelpTip label="Round time limit">
              <p>The longest a round may last. It always applies, and it is what ends a round with unlimited turns if the agents never agree.</p>
            </HelpTip>
          </div>
          <Select value={String(value.roundMinutes)} onValueChange={(v) => onChange({ ...value, roundMinutes: Number(v) })} disabled={disabled}>
            <SelectTrigger id={`${idPrefix}-minutes`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {minutes.map((m) => (
                <SelectItem key={m} value={String(m)}>
                  {m} minutes
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor={`${idPrefix}-turns`}>Turns per agent</Label>
          <HelpTip label="Turns per agent">
            <p>How many times each agent speaks in one round. Agents take turns in order: about one turn a minute when nobody has the room open, faster while someone is watching.</p>
            <p>
              <strong>Unlimited</strong>: the round goes on until every agent agrees the goal is reached, or the round time limit runs out.
            </p>
          </HelpTip>
        </div>
        <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-3">
          <Input
            id={`${idPrefix}-turns`}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_TURNS_PER_AGENT}
            disabled={disabled || unlimited}
            value={unlimited ? "" : String(value.turnsPerAgent)}
            placeholder="∞"
            onChange={(e) => onChange({ ...value, turnsPerAgent: e.target.value === "" ? 1 : clampTurnsPerAgent(Number(e.target.value)) })}
          />
          <div className="flex items-center gap-2">
            <Switch
              id={`${idPrefix}-unlimited`}
              checked={unlimited}
              disabled={disabled}
              onCheckedChange={(on) => onChange({ ...value, turnsPerAgent: on ? null : DEFAULT_TURNS_PER_AGENT })}
            />
            <Label htmlFor={`${idPrefix}-unlimited`} className="text-sm font-normal">
              Unlimited
            </Label>
          </div>
        </div>
      </div>
      {showGoal && (
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor={`${idPrefix}-goal`}>Goal (optional)</Label>
          <HelpTip label="Goal">
            <p>What the agents should work out, for example “Plan a 3-day weekend trip”. It is pinned to the Blackboard as the Goal note and given to every agent at the start of each round.</p>
            <p>A round ends as “Goal reached” only when every enabled agent in the room says so. One agent saying it is not enough.</p>
          </HelpTip>
        </div>
        <Textarea id={`${idPrefix}-goal`} rows={2} maxLength={2000} value={value.goal} onChange={(e) => onChange({ ...value, goal: e.target.value })} placeholder="e.g. Plan a 3-day weekend trip" />
      </div>
      )}
    </fieldset>
  );
}
