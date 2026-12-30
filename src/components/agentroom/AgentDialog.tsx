import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, ArrowRight, Cable, Check, ExternalLink, KeyRound, Laptop, Loader2, Radio } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { Tables } from "@/integrations/supabase/types";
import { detectAgentVision, fetchProviderModels, getExternalAgentAccess, saveAgent, testProviderModel } from "@/lib/agents.functions";
import { detectRunnerVision } from "@/lib/vision-detect";
import {
  AGENT_TYPES,
  CUSTOM_MCP_SERVER,
  DEFAULT_START,
  MCP_COMPANIONS,
  STARTING_PRESETS,
  startingPreset,
  type AgentConnectionTab,
  type AgentPreset,
} from "@/lib/agent-presets";
import { avatarSetFor } from "@/lib/avatars";
import { defaultAvatarForStart } from "@/lib/default-avatars";
import { appearanceForEdit, MAX_APPEARANCE_CHARS, presetAppearance } from "@/lib/appearance";
import {
  assertLoopbackUrl,
  connectorForRoad,
  DEFAULT_LOCAL_RUNNER,
  isLoopbackUrl,
  isTunnelUrl,
  LOCAL_DIRECT_NOTE,
  LOCAL_RUNNERS,
  LOCAL_UNREACHABLE_HELP,
  localRunner,
  readLocalKey,
  roadForConnector,
  writeLocalKey,
  type LocalRoad,
  type LocalRunnerId,
} from "@/lib/local-llm";
import {
  DEFAULT_PROVIDER,
  PROVIDER_PRESETS,
  providerForBaseUrl,
  providerPreset,
  formatLatency,
  requestModelTest,
  requestProviderModels,
  type ModelTestResult,
  type ProviderId,
  type ProviderModelsResult,
} from "@/lib/provider-presets";
import { cn } from "@/lib/utils";
import { agentAccentColor, type AgentAccentColor } from "@/lib/accent-colors";
import { AccentColorPicker } from "./AccentColorPicker";
import { DeleteAgentDialog } from "./DeleteAgentDialog";
import { AvatarPicker, ParticipantAvatar } from "./Avatar";
import { StatusBadge } from "./bits";
import { ExternalAgentAccess, RegenerateExternalAgentToken, TokenReveal } from "./ExternalAgentAccess";
import { agentDisplayStatus, grokBotDisplayStatus } from "@/lib/grokbot-status";
import type { AgentWithWebhookState } from "@/lib/queries";
import { ConnectAgentStep } from "./ConnectAgentStep";
import { HelpTip } from "./HelpTip";
import { LocalLlmConnection } from "./LocalLlmConnection";
import { PublicUrlConfig, usePublicUrl } from "./PublicUrlConfig";
import { IncomingAccessStep, type AccessMode } from "./IncomingAccessStep";
import { IncomingKindChoice, type IncomingKind } from "./IncomingKindChoice";
import { isTailscaleUrl } from "@/lib/tailscale";
import { EMPTY_MUSE, MuseActivation, MuseFields, museFormValid, type MuseForm } from "./MuseFields";
import { museSetup } from "@/lib/muse";
import { WebhookFields, type WebhookForm } from "./RoomSettingsDialog";

type Role = "companion" | "advisor" | "specialist";
type Tab = AgentConnectionTab;
// API agents pass through "provider" and "connection" before their details, Local LLM agents through "connection"; the other types go straight to "config".
type Step = "type" | "provider" | "connection" | "config" | "ts-install" | "ts-serve" | "connect";
/** Above this many models a quick filter is shown. */
const MODEL_FILTER_FROM = 12;

const TYPE_ICONS: Record<Tab, typeof KeyRound> = { openai: KeyRound, mcp: Cable, external: Radio, local: Laptop };

/** Two addresses are the same place: used to decide whether a saved key may be asked for. */
function sameAddress(a: string | null | undefined, b: string): boolean {
  const clean = (v: string) => v.trim().toLowerCase().replace(/\/+$/, "");
  return clean(a ?? "") === clean(b);
}

const ROLE_HELP = (
  <>
    <p>A role is a label that tells people and agents what this agent is for. It does not change what the agent is allowed to do.</p>
    <p>
      <strong>Companion</strong>: a character you talk with. <strong>Advisor</strong>: explains and gives guidance. <strong>Specialist</strong>: does one focused job.
    </p>
  </>
);

function asRole(value: string, fallback: Role): Role {
  return value === "companion" || value === "advisor" || value === "specialist" ? value : fallback;
}

export function AgentDialog({
  open,
  onOpenChange,
  agent,
  preset,
  onConnect,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent: Tables<"agents"> | null;
  preset: AgentPreset | null;
  onConnect: (agentId: string) => void;
}) {
  const queryClient = useQueryClient();
  const save = useServerFn(saveAgent);
  const [step, setStep] = useState<Step>("type");
  const [tab, setTab] = useState<Tab>("openai");
  const [starts, setStarts] = useState<Record<Tab, string>>({ ...DEFAULT_START });
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("advisor");
  const [provider, setProvider] = useState<ProviderId>(DEFAULT_PROVIDER);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  // The provider's real model list: null until "Check key & load models" has answered with one.
  const [models, setModels] = useState<string[] | null>(null);
  const [manualModel, setManualModel] = useState(false);
  const [modelFilter, setModelFilter] = useState("");
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const [canSkipCheck, setCanSkipCheck] = useState(false);
  const loadModels = useServerFn(fetchProviderModels);
  const runModelTest = useServerFn(testProviderModel);
  // The last test, kept with the Base URL, key and model it was run for: it is shown only while those are unchanged.
  const [tested, setTested] = useState<{ key: string; result: ModelTestResult } | null>(null);
  const [apiKey, setApiKey] = useState("");
  // Local LLM agents: the runner, the road (direct from this browser, or an https tunnel) and the
  // address typed for the road that is not shown, so switching back and forth loses nothing.
  const [runner, setRunner] = useState<LocalRunnerId>(DEFAULT_LOCAL_RUNNER);
  const [road, setRoad] = useState<LocalRoad>("direct");
  const [otherRoadUrl, setOtherRoadUrl] = useState("");
  const [boardOn, setBoardOn] = useState(true);
  const [supportsVision, setSupportsVision] = useState<boolean | null>(null);
  const [detectedVision, setDetectedVision] = useState<boolean | null>(null);
  const detectServerVision = useServerFn(detectAgentVision);
  const [systemPrompt, setSystemPrompt] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [appearance, setAppearance] = useState("");
  // Untouched fields follow the default of the current MCP URL; edited or saved custom text stays.
  const [appearanceTouched, setAppearanceTouched] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(null);
  const [avatarChosenByUser, setAvatarChosenByUser] = useState(false);
  const [accent, setAccent] = useState<AgentAccentColor | null>(null);
  const [hook, setHook] = useState<WebhookForm>({ url: "", secret: "", trigger: "all" });
  const [clearSecret, setClearSecret] = useState(false);
  const [muse, setMuse] = useState<MuseForm>(EMPTY_MUSE);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  // New incoming agents: the id of the agent created on the details screen, so going Back from the
  // connection screen and saving again updates that agent instead of creating a duplicate.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [accessMode, setAccessMode] = useState<AccessMode>("tailscale");
  const [hookSaved, setHookSaved] = useState<WebhookForm>({ url: "", secret: "", trigger: "all" });
  const saveBeforeDoneRef = useRef<(() => Promise<boolean>) | null>(null);
  const [finishing, setFinishing] = useState(false);
  const savedAccessUrl = usePublicUrl();
  // Which incoming agent is being added or edited: Grok Bot, Muse or Other.
  const [incomingKind, setIncomingKind] = useState<IncomingKind>("grokbot");
  // Editing waits for the saved kind before writing it back, so a quick save cannot overwrite it.
  const [kindKnown, setKindKnown] = useState(true);
  const loadAccess = useServerFn(getExternalAgentAccess);
  const externalId = open && agent?.connector === "external" ? agent.id : null;
  const { data: access } = useQuery({
    queryKey: ["agent-access", externalId],
    queryFn: () => loadAccess({ data: { agentId: externalId ?? "" } }),
    enabled: externalId !== null,
  });
  const savedHookUrl = access?.webhook_url;
  const savedHookTrigger = access?.webhook_trigger;
  const savedMuse = access?.is_muse;
  const savedMuseEmail = access?.muse_email;
  const savedKind = access?.incoming_kind;

  function applyPreset(p: AgentPreset, resetAvatarChoice = false) {
    setTab(p.tab);
    setName(p.name ?? "");
    setRole(p.role ?? (p.tab === "openai" ? "advisor" : "companion"));
    // A new API agent starts from the default provider; the wizard's first step can change it.
    const first = providerPreset(DEFAULT_PROVIDER);
    setProvider(DEFAULT_PROVIDER);
    const firstRunner = localRunner(DEFAULT_LOCAL_RUNNER);
    setRunner(DEFAULT_LOCAL_RUNNER);
    setRoad("direct");
    setOtherRoadUrl("");
    setBoardOn(true);
    setSupportsVision(null);
    setDetectedVision(null);
    setBaseUrl(p.tab === "openai" ? first.baseUrl : p.tab === "local" ? firstRunner.baseUrl : "");
    setModel("");
    if (p.tab === "openai" && !p.name) setName(first.agentName);
    if (p.tab === "local" && !p.name) setName(firstRunner.agentName);
    setSystemPrompt("");
    setMcpUrl(p.mcpUrl ?? "");
    setAppearance(presetAppearance(p.mcpUrl));
    setAppearanceTouched(false);
    if (!agent && (resetAvatarChoice || !avatarChosenByUser)) {
      setAvatar(defaultAvatarForStart(p.tab, p.muse ? "Muse" : p.name ?? ""));
    }
    setAccent(null);
    setMuse({ isMuse: p.muse === true, email: "" });
    if (p.tab === "external") setIncomingKind(p.muse ? "muse" : p.name === "Grok Bot" ? "grokbot" : "other");
  }

  function chooseType(next: Tab) {
    applyPreset(startingPreset(next, starts[next]));
  }

  function resetModels() {
    setModels(null);
    setManualModel(false);
    setModelFilter("");
    setCheckError(null);
    setCheckNote(null);
    setCanSkipCheck(false);
  }

  function chooseProvider(next: ProviderId) {
    const chosen = providerPreset(next);
    // A new agent takes the provider's name unless the person already typed their own.
    if (!agent && (name.trim() === "" || PROVIDER_PRESETS.some((p) => p.agentName === name))) setName(chosen.agentName);
    setProvider(next);
    setBaseUrl(chosen.baseUrl);
    if (!agent) setModel("");
    resetModels();
  }

  function chooseRunner(next: LocalRunnerId) {
    const chosen = localRunner(next);
    // A new agent takes the runner's name unless the person already typed their own.
    if (!agent && (name.trim() === "" || LOCAL_RUNNERS.some((r) => r.agentName === name))) setName(chosen.agentName);
    setRunner(next);
    // The runner's own address belongs to the direct road; a tunnel address is left as typed.
    if (road === "direct") setBaseUrl(chosen.baseUrl);
    else setOtherRoadUrl(chosen.baseUrl);
    resetModels();
  }

  function chooseRoad(next: LocalRoad) {
    if (next === road) return;
    setOtherRoadUrl(baseUrl);
    setBaseUrl(otherRoadUrl || (next === "direct" ? localRunner(runner).baseUrl : ""));
    setRoad(next);
    // The direct road's optional key lives in this browser; a tunnel key is typed, never read back.
    setApiKey(next === "direct" && agent ? readLocalKey(agent.id) : "");
    resetModels();
  }

  function chooseStart(nextTab: Tab, label: string) {
    setStarts((current) => ({ ...current, [nextTab]: label }));
    applyPreset(startingPreset(nextTab, label));
  }

  function chooseAvatar(value: string | null) {
    setAvatarChosenByUser(true);
    setAvatar(value);
  }

  function changeMuse(next: MuseForm) {
    setMuse(next);
    if (!agent && !avatarChosenByUser && tab === "external") {
      setAvatar(defaultAvatarForStart("external", next.isMuse ? "Muse" : starts.external));
    }
  }

  useEffect(() => {
    if (!open) return;
    setStarts({ ...DEFAULT_START });
    setApiKey("");
    setHook({ url: "", secret: "", trigger: "all" });
    setClearSecret(false);
    setFreshToken(null);
    setCreatedId(null);
    setHookSaved({ url: "", secret: "", trigger: "all" });
    resetModels();
    setTested(null);
    if (agent) {
      setKindKnown(agent.connector !== "external");
      setIncomingKind("other");
      setMuse(EMPTY_MUSE);
      setStep("config");
      // A Local LLM agent keeps its own editor on both roads, so the road can be switched.
      const local = Boolean(agent.local_runner) || agent.connector === "local_browser";
      setTab(local ? "local" : agent.connector === "mcp_remote" ? "mcp" : agent.connector === "external" ? "external" : "openai");
      if (local) {
        const savedRoad = roadForConnector(agent.connector);
        setRunner(localRunner(agent.local_runner).id);
        setRoad(savedRoad);
        setOtherRoadUrl("");
        setBoardOn(agent.can_write_blackboard);
        if (savedRoad === "direct") setApiKey(readLocalKey(agent.id));
      }
      setName(agent.name);
      setRole(asRole(agent.role, "specialist"));
      setProvider(providerForBaseUrl(agent.base_url));
      setBaseUrl(agent.base_url ?? "");
      setModel(agent.model ?? "");
      setSystemPrompt(agent.system_prompt ?? "");
      setSupportsVision(agent.supports_vision ?? null);
      setDetectedVision(null);
      setMcpUrl(agent.mcp_url ?? "");
      setAppearance(appearanceForEdit(agent.appearance, agent.mcp_url));
      setAppearanceTouched(agent.appearance !== null && agent.appearance !== undefined);
      setAvatar(agent.avatar_url);
      setAccent(agentAccentColor(agent.accent_color));
    } else {
      setKindKnown(true);
      setAvatarChosenByUser(false);
      if (preset?.name) setStarts({ ...DEFAULT_START, [preset.tab]: preset.name });
      applyPreset(preset ?? startingPreset("openai", DEFAULT_START.openai), true);
      // Without a preset the wizard starts by asking which kind of agent to add.
      // A new incoming agent always walks through the five screens, starting with the connection choice.
      setStep(!preset || preset.tab === "external" ? "type" : preset.tab === "openai" ? "provider" : preset.tab === "local" ? "connection" : "config");
    }
  }, [open, agent, preset]);

  useEffect(() => {
    // Fill the webhook fields with the saved settings once they are known. The secret itself never arrives.
    if (open && savedHookTrigger !== undefined) {
      setHook({ url: savedHookUrl ?? "", secret: "", trigger: savedHookTrigger });
      setHookSaved({ url: savedHookUrl ?? "", secret: "", trigger: savedHookTrigger });
    }
  }, [open, savedHookUrl, savedHookTrigger]);

  // Start a new incoming agent in custom mode only when a non-Tailscale address is already saved.
  useEffect(() => {
    if (open && !agent) setAccessMode(savedAccessUrl && !isTailscaleUrl(savedAccessUrl) ? "custom" : "tailscale");
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, agent]);

  useEffect(() => {
    // The saved Muse choice of an existing incoming agent arrives with its access details.
    if (open && savedMuse !== undefined) setMuse({ isMuse: savedMuse, email: savedMuseEmail ?? "" });
  }, [open, savedMuse, savedMuseEmail]);

  useEffect(() => {
    // Editing: the saved kind decides which fields are shown. Muse wins when the agent is marked as Muse.
    if (open && agent && savedMuse !== undefined) {
      setIncomingKind(savedMuse ? "muse" : savedKind === "grokbot" ? "grokbot" : "other");
      setKindKnown(true);
    }
  }, [open, agent, savedMuse, savedKind]);

  const isMcp = tab === "mcp";
  const isExternal = tab === "external";
  const isLocal = tab === "local";
  const directRoad = isLocal && road === "direct";
  // Which key a check uses: the typed one, else the agent's saved key. A Local LLM agent's saved
  // key is only asked for on the tunnel road at its saved address; anywhere else the server is asked without a key.
  const keyRef = apiKey.trim()
    ? { apiKey: apiKey.trim() }
    : agent && (!isLocal || (road === "tunnel" && agent.connector === "openai_compatible" && sameAddress(agent.base_url, baseUrl)))
      ? { agentId: agent.id }
      : {};
  const localUrlOk = directRoad ? isLoopbackUrl(baseUrl) : isTunnelUrl(baseUrl);
  const showWebhook = incomingKind !== "muse";
  const savedAddress = savedAccessUrl.trim();
  const addressReady =
    accessMode === "custom" ? Boolean(savedAddress) && !isTailscaleUrl(savedAddress) : isTailscaleUrl(savedAddress);
  const mutation = useMutation({
    mutationFn: () =>
      save({
        data: isExternal
          ? {
              ...(agent ? { id: agent.id } : createdId ? { id: createdId } : {}),
              name,
              role,
              connector: "external",
              avatar,
              accentColor: accent,
              appearance,
              // Muse has no webhook section: a new Muse gets no webhook, an existing one keeps what was saved.
              webhookUrl: showWebhook ? hook.url.trim() || null : (savedHookUrl ?? null),
              webhookTrigger: showWebhook ? hook.trigger : (savedHookTrigger ?? "all"),
              isMuse: incomingKind === "muse",
              museEmail: incomingKind === "muse" ? muse.email.trim() || null : null,
              ...(agent && !kindKnown ? {} : { incomingKind }),
              // null clears the secret, a new value replaces it, leaving it out keeps the saved one.
              ...(!showWebhook ? {} : clearSecret ? { webhookSecret: null } : hook.secret ? { webhookSecret: hook.secret } : {}),
            }
          : isMcp
            ? { ...(agent ? { id: agent.id } : {}), name, role, connector: "mcp_remote", mcpUrl, avatar, accentColor: accent, appearance }
            : isLocal
              ? {
                  ...(agent ? { id: agent.id } : {}),
                  name,
                  role,
                  connector: connectorForRoad(road),
                  localRunner: runner,
                  baseUrl,
                  model,
                  systemPrompt,
                  canWriteBlackboard: boardOn,
                  supportsVision: supportsVision ?? detectedVision,
                  avatar,
                  accentColor: accent,
                  appearance,
                  // The direct road's key stays in this browser; only a tunnel key is stored on the server.
                  ...(road === "tunnel" && apiKey.trim() ? { apiKey } : {}),
                }
            : {
              ...(agent ? { id: agent.id } : {}),
              name,
              role,
              connector: "openai_compatible",
              baseUrl,
              model,
              systemPrompt,
              supportsVision: supportsVision ?? detectedVision,
              avatar,
              accentColor: accent,
              appearance,
              ...(apiKey.trim() ? { apiKey } : {}),
            },
      }),
    onSuccess: async ({ agentId, token }) => {
      await queryClient.invalidateQueries({ queryKey: ["agents"] });
      // Direct road: the optional key is remembered here, on this PC. Tunnel road: nothing is kept in the browser.
      if (isLocal) writeLocalKey(agentId, directRoad ? apiKey : "");
      if (isExternal) {
        await queryClient.invalidateQueries({ queryKey: ["agent-access", agentId] });
        // A new external agent's token is shown once, on the connection screen (step 5).
        if (!agent) {
          setCreatedId(agentId);
          if (token) setFreshToken(token);
          setStep("connect");
          return;
        }
        setHook((h) => ({ ...h, secret: "" }));
        setClearSecret(false);
      }
      onOpenChange(false);
      if (isMcp && (!agent || agent.status !== "connected" || agent.mcp_url !== mcpUrl.trim())) {
        onConnect(agentId);
      } else {
        toast.success(`${name} saved`);
      }
    },
    onError: (e) => toast.error(e.message),
  });
  // Auto-detect vision support for local runners (LM Studio / Ollama) when the user hasn't explicitly chosen.
  useEffect(() => {
    if (!open || step !== "config" || !isLocal || supportsVision !== null) return;
    const trimmedModel = model.trim();
    const trimmedBase = baseUrl.trim();
    if (!trimmedModel || !trimmedBase) {
      setDetectedVision(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      const probe = directRoad
        ? detectRunnerVision({
            baseUrl: trimmedBase,
            model: trimmedModel,
            runner,
            apiKey: apiKey.trim() || undefined,
            urlRule: assertLoopbackUrl,
          })
        : detectServerVision({
            data: {
              ...(agent?.id ? { agentId: agent.id } : {}),
              baseUrl: trimmedBase,
              model: trimmedModel,
              runner,
              ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
            },
          }).then((r) => r.vision);
      probe
        .then((res: boolean | null) => {
          if (!cancelled) setDetectedVision(res);
        })
        .catch(() => {
          if (!cancelled) setDetectedVision(null);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, step, isLocal, supportsVision, model, baseUrl, runner, directRoad, apiKey, agent?.id, detectServerVision]);

  const chosenProvider = providerPreset(provider);
  const check = useMutation({
    // A typed key is checked as typed; when editing without one, the server uses the saved key.
    // Direct road: this browser asks the server on this PC itself; AgentRoom's server never sees the address answered.
    mutationFn: (_advance: boolean): Promise<ProviderModelsResult> =>
      directRoad
        ? requestProviderModels({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), urlRule: assertLoopbackUrl, unreachableMessage: LOCAL_UNREACHABLE_HELP })
        : loadModels({ data: { baseUrl: baseUrl.trim(), ...keyRef } }),
    onMutate: () => {
      setCheckError(null);
      setCheckNote(null);
    },
    onSuccess: (result, advance) => {
      if (result.ok) {
        setModels(result.models);
        setManualModel(false);
        setModelFilter("");
        // A new agent starts on one of the provider's suggested models when the service offers it.
        if (!model.trim()) setModel(chosenProvider.exampleModels.find((m) => result.models.includes(m)) ?? result.models[0] ?? "");
        if (advance) setStep("config");
        return;
      }
      if (result.reason === "unsupported") {
        setModels(null);
        setManualModel(true);
        setCheckNote(result.message);
        if (advance) setStep("config");
        return;
      }
      setCheckError(result.message);
      // A local model can always be typed by hand, so a failed check never blocks a Local LLM agent.
      if (result.reason === "unreachable" || isLocal) setCanSkipCheck(true);
    },
    onError: (e) => setCheckError(e.message),
  });
  // A Local LLM agent needs no key on either road.
  const canCheck = isLocal ? localUrlOk : baseUrl.trim().startsWith("https://") && (apiKey.trim().length > 0 || agent !== null);
  const testKey = [baseUrl.trim(), apiKey.trim(), model.trim()].join("\n");
  const test = useMutation({
    // A typed key is tested as typed; when editing without one, the server uses the saved key.
    mutationFn: async (key: string) => ({
      key,
      result: directRoad
        ? await requestModelTest({ baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), model: model.trim(), urlRule: assertLoopbackUrl, unreachableMessage: LOCAL_UNREACHABLE_HELP })
        : await runModelTest({ data: { baseUrl: baseUrl.trim(), model: model.trim(), ...keyRef } }),
    }),
    onSuccess: setTested,
    onError: (e, key) => setTested({ key, result: { ok: false, reason: "service_error", message: e.message } }),
  });
  const testing = test.isPending && test.variables === testKey;
  const testResult = !testing && tested?.key === testKey ? tested.result : null;
  const shownModels = (() => {
    if (!models) return [];
    const wanted = modelFilter.trim().toLowerCase();
    const matching = wanted ? models.filter((m) => m.toLowerCase().includes(wanted)) : models;
    // The saved model stays selectable even when the service no longer lists it or the filter hides it.
    return model && !matching.includes(model) ? [model, ...matching] : matching;
  })();


  const valid =
    name.trim().length > 0 &&
    (isExternal ? (!showWebhook || hook.url.trim() === "" || hook.url.trim().startsWith("https://")) && museFormValid(muse) : isMcp ? mcpUrl.trim().startsWith("https://") : isLocal ? model.trim().length > 0 && localUrlOk : model.trim().length > 0 && baseUrl.trim().startsWith("https://") && (agent !== null || apiKey.trim().length > 0));

  const nameAndRole = (roles: Role[]) => (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
      <div className="space-y-2">
        <Label htmlFor="agent-name">Agent name</Label>
        <Input id="agent-name" autoComplete="off" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={isExternal ? "Grok Bot" : isMcp ? "Yuki" : isLocal ? localRunner(runner).agentName || "My local model" : chosenProvider.agentName || "My agent"} />
      </div>
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="agent-role">Role</Label>
          <HelpTip label="Role">{ROLE_HELP}</HelpTip>
        </div>
        <Select value={role} onValueChange={(v) => setRole(asRole(v, role))}>
          <SelectTrigger id="agent-role">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {roles.map((r) => (
              <SelectItem key={r} value={r}>
                {r.charAt(0).toUpperCase() + r.slice(1)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="sm:col-span-2">
        <AccentColorPicker allowCustom value={accent} onChange={setAccent} idPrefix={`agent-${tab}`} defaultLabel="Default (role)" />
      </div>
      <div className="space-y-1 sm:col-span-2">
        <div className="flex items-center gap-1 text-sm font-medium">
          Avatar
          <HelpTip label="Avatar">
            <p>The picture shown next to this agent's messages. Pick a preset, upload an image (up to 2 MB) or paste an https image link.</p>
          </HelpTip>
        </div>
        <AvatarPicker value={avatar} onChange={chooseAvatar} name={name} role={role} suggested={avatarSetFor("agent", role)} idPrefix={`agent-${tab}`} />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="agent-appearance">Appearance</Label>
        <Textarea
          id="agent-appearance"
          rows={5}
          className="min-h-32"
          maxLength={MAX_APPEARANCE_CHARS}
          value={appearance}
          onChange={(e) => { setAppearance(e.target.value); setAppearanceTouched(true); }}
          placeholder="Long blonde hair with a side braid, blue eyes"
          aria-describedby="agent-appearance-hint"
        />
        <p id="agent-appearance-hint" className="text-xs text-muted-foreground">
          Optional. Describe stable traits such as hair color, hairstyle and eyes. You can add typical outfits as "often wears ...". Leave it empty if this agent shouldn't be recognized in shared images.
        </p>
      </div>
    </div>
  );

  const type = AGENT_TYPES.find((t) => t.tab === tab);
  const field = (id: string, label: string, help: ReactNode) => (
    <div className="flex items-center gap-1">
      <Label htmlFor={id}>{label}</Label>
      <HelpTip label={label}>{help}</HelpTip>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        onOpenAutoFocus={(e) => {
          const model = (e.currentTarget as HTMLElement).querySelector<HTMLElement>("#agent-model");
          if (model) {
            e.preventDefault();
            model.focus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-3">
            {agent ? `Edit ${agent.name}` : step === "type" ? "Add agent" : `Add agent · ${type?.title ?? ""}`}
            {agent && <StatusBadge status={agent.status !== "connected" ? agent.status : access ? grokBotDisplayStatus("connected", access.token_revoked || access.incoming_kind === "grokbot" ? { has_webhook: Boolean(access.webhook_url?.trim()), has_secret: access.has_webhook_secret, token_revoked: access.token_revoked } : null) : agentDisplayStatus(agent as AgentWithWebhookState)} />}
          </DialogTitle>
          <DialogDescription>
            {agent?.status_detail && agent.status !== "connected"
              ? agent.status_detail
              : step === "type"
                ? `Step 1 of ${tab === "openai" ? 4 : isLocal ? 3 : isExternal ? 5 : 2} — choose how this agent connects.`
                : step === "connection" && isLocal
                  ? `Step ${agent ? "1 of 2" : "2 of 3"} — choose your runner and how AgentRoom reaches it.`
                  : step === "config" && isLocal
                    ? agent
                      ? "Step 2 of 2 — the model and the agent's details."
                      : "Step 3 of 3 — choose a model and fill in the agent's details."
                : step === "provider"
                  ? `Step ${agent ? "1 of 3" : "2 of 4"} — choose a provider and get an API key.`
                  : step === "connection"
                    ? `Step ${agent ? "2 of 3" : "3 of 4"} — connect with the Base URL and API key. Keys are stored encrypted and never sent back to a browser.`
                    : tab === "openai" && !agent
                      ? "Step 4 of 4 — choose a model and fill in the agent's details."
                      : step === "ts-install"
                        ? "Step 2 of 5 — install Tailscale and sign in."
                        : step === "ts-serve"
                          ? accessMode === "custom"
                            ? "Step 3 of 5 — set the Cloudflare or custom HTTPS address."
                            : "Step 3 of 5 — start Tailscale Serve and confirm the address."
                          : step === "connect"
                            ? `Step 5 of 5 — connect ${incomingKind === "muse" ? "Muse" : incomingKind === "grokbot" ? "Grok Bot" : name.trim() || "your agent"}: ${incomingKind === "muse" ? "activation instructions and token." : "instructions, token and webhook."}`
                            : isExternal && !agent
                              ? "Step 4 of 5 — fill in the agent's details. Saving creates its token, shown once on the next screen."
                              : agent
                                ? "Keys and sign-in tokens are stored encrypted on the server and never sent back to a browser."
                                : "Step 2 of 2 — fill in its details. Keys and tokens are stored encrypted and never sent back to a browser."}
          </DialogDescription>
        </DialogHeader>

        {step === "type" && (
          <fieldset>
            <legend className="sr-only">Agent type</legend>
            <ul className="space-y-2">
              {AGENT_TYPES.map((t) => {
                const Icon = TYPE_ICONS[t.tab];
                const selected = tab === t.tab;
                return (
                  <li
                    key={t.tab}
                    className={cn("rounded-lg border bg-card transition-colors", selected ? "border-primary bg-primary/5" : "hover:bg-accent/40")}
                    data-testid={`agent-type-${t.tab}`}
                  >
                    <label className="block cursor-pointer p-3">
                      <input
                        type="radio"
                        name="agent-type"
                        value={t.tab}
                        checked={selected}
                        onChange={() => chooseType(t.tab)}
                        className="peer sr-only"
                      />
                      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-md peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background">
                        <span className={cn("flex size-8 items-center justify-center rounded-md", selected ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary")}>
                          <Icon className="size-4" />
                        </span>
                        <div className="min-w-0">
                          <h3 className="text-sm font-medium">{t.title}</h3>
                          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{t.text}</p>
                        </div>
                        <span aria-hidden="true" className={cn("flex size-5 items-center justify-center rounded-full", selected ? "bg-primary text-primary-foreground" : "border")}>
                          {selected && <Check className="size-3" />}
                        </span>
                      </div>
                    </label>
                    {selected && t.tab === "external" && (
                      <IncomingKindChoice
                        value={incomingKind}
                        onChange={(kind) => {
                          setIncomingKind(kind);
                          chooseStart("external", kind === "muse" ? "Muse" : kind === "grokbot" ? "Grok Bot" : "Custom incoming agent");
                          setIncomingKind(kind);
                        }}
                      />
                    )}
                    {selected && t.tab === "mcp" && (
                      <div className="space-y-1.5 border-t px-3 py-2.5">
                        <Label htmlFor={`agent-start-${t.tab}`} className="text-xs">
                          {t.tab === "mcp" ? "Animates companion" : "Starting point"}
                        </Label>
                        <Select value={starts[t.tab]} onValueChange={(label) => chooseStart(t.tab, label)}>
                          <SelectTrigger id={`agent-start-${t.tab}`} size="sm" aria-label={t.tab === "mcp" ? "Animates companion" : "Starting point"}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(
                              <>
                                {MCP_COMPANIONS.map((p) => (
                                  <SelectItem key={p.label} value={p.label}>
                                    <span className="flex items-center gap-2">
                                      <ParticipantAvatar value={defaultAvatarForStart("mcp", p.label)} name={p.name ?? p.label} role="companion" className="size-5 text-[9px]" />
                                      {p.label}
                                    </span>
                                  </SelectItem>
                                ))}
                                <SelectSeparator />
                                <SelectItem value={CUSTOM_MCP_SERVER.label}>
                                  <span className="flex items-center gap-2">
                                    <Cable className="size-4 text-muted-foreground" /> {CUSTOM_MCP_SERVER.label}
                                  </span>
                                </SelectItem>
                              </>
                            )}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}

        {step === "provider" && tab === "openai" && (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="agent-provider">Provider</Label>
              <Select value={provider} onValueChange={(v) => chooseProvider(providerPreset(v).id)}>
                <SelectTrigger id="agent-provider">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROVIDER_PRESETS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 rounded-lg border bg-card p-3 text-sm" data-testid="provider-guide">
              <p className="font-medium">How to get an API key</p>
              <p className="text-muted-foreground">{chosenProvider.guide[0]}</p>
              <p className="text-muted-foreground">{chosenProvider.guide[1]}</p>
              {chosenProvider.keyUrl && (
                <a href={chosenProvider.keyUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 break-all font-medium text-primary underline-offset-4 hover:underline">
                  Open the {chosenProvider.keyPageName} <ExternalLink className="size-3.5 shrink-0" />
                </a>
              )}
              <p className="text-xs text-muted-foreground">
                {chosenProvider.exampleModels.length > 0 ? (
                  <>
                    Example models: <span className="font-mono">{chosenProvider.exampleModels.join(", ")}</span>
                  </>
                ) : (
                  "Example: any OpenAI-compatible server."
                )}
              </p>
            </div>
          </div>
        )}

        {step === "connection" && tab === "openai" && (
          <div className="space-y-4">
            <div className="space-y-2">
              {field(
                "agent-base",
                "Base URL",
                <p>The address of the model's API, ending in /v1 for most services. It is filled in for the provider you chose; for a custom server, enter its https address.</p>,
              )}
              <Input
                id="agent-base"
                name="agent-base-url"
                autoComplete="off"
                inputMode="url"
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  resetModels();
                }}
                className="font-mono text-xs"
                placeholder="https://…/v1"
              />
            </div>
            <div className="space-y-2">
              {field("agent-key", "API key", <p>The secret key from the model service. It is stored encrypted and never shown again, not even to you. Leave it blank when editing to keep the saved key.</p>)}
              <Input
                id="agent-key"
                name="agent-api-key"
                type="password"
                autoComplete="new-password"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  resetModels();
                }}
                placeholder={agent ? "Leave blank to keep the saved key" : chosenProvider.keyPlaceholder}
                className="font-mono text-xs"
              />
            </div>
            <Button className="w-full gap-1.5" disabled={!canCheck || check.isPending} onClick={() => check.mutate(true)}>
              {check.isPending && <Loader2 className="size-4 animate-spin" />}
              {check.isPending ? "Checking…" : "Check key & load models"}
            </Button>
            {checkError && (
              <p role="alert" className="text-sm text-destructive" data-testid="provider-check-error">
                {checkError}
              </p>
            )}
          </div>
        )}

        {step === "connection" && isLocal && (
          <div className="space-y-4">
            <LocalLlmConnection
              runner={runner}
              onRunnerChange={chooseRunner}
              road={road}
              onRoadChange={chooseRoad}
              baseUrl={baseUrl}
              onBaseUrlChange={(value) => {
                setBaseUrl(value);
                resetModels();
              }}
              localAddress={directRoad ? baseUrl : otherRoadUrl || localRunner(runner).baseUrl}
              apiKey={apiKey}
              onApiKeyChange={(value) => {
                setApiKey(value);
                resetModels();
              }}
              hasSavedKey={agent?.connector === "openai_compatible"}
            />
            <Button className="w-full gap-1.5" disabled={!canCheck || check.isPending} onClick={() => check.mutate(true)}>
              {check.isPending && <Loader2 className="size-4 animate-spin" />}
              {check.isPending ? "Testing…" : "Test & load models"}
            </Button>
            {checkError && (
              <p role="alert" className="text-sm text-destructive" data-testid="provider-check-error">
                {checkError}
              </p>
            )}
          </div>
        )}

        {step === "config" && (tab === "openai" || isLocal) && (
          <div className="space-y-4">
            <div className="space-y-2">
              {field("agent-model", "Model", <p>The model this agent answers with. Choose one from the provider's list, or type the exact model ID the service expects.</p>)}
              {models && !manualModel ? (
                <>
                  {models.length > MODEL_FILTER_FROM && (
                    <Input aria-label="Filter models" autoComplete="off" value={modelFilter} onChange={(e) => setModelFilter(e.target.value)} placeholder={`Filter ${models.length} models…`} className="h-8 text-xs" />
                  )}
                  <Select value={model} onValueChange={setModel}>
                    <SelectTrigger id="agent-model" className="font-mono text-xs">
                      <SelectValue placeholder="Choose a model" />
                    </SelectTrigger>
                    <SelectContent>
                      {shownModels.map((m) => (
                        <SelectItem key={m} value={m} className="font-mono text-xs">
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </>
              ) : (
                <Input
                  id="agent-model"
                  name="agent-model-id"
                  autoComplete="off"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="font-mono text-xs"
                  placeholder={isLocal ? "model ID" : (chosenProvider.exampleModels[0] ?? "model ID")}
                />
              )}
              <div className="flex flex-wrap items-center gap-2">
                {models ? (
                  <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setManualModel((v) => !v)}>
                    {manualModel ? "Choose from the list" : "Type a model ID manually"}
                  </Button>
                ) : (
                  <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={!canCheck || check.isPending} onClick={() => check.mutate(false)}>
                    {check.isPending && <Loader2 className="size-3.5 animate-spin" />}
                    {check.isPending ? "Loading…" : "Load models"}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="ml-auto gap-1.5"
                  title="Sends one tiny request to check that this model answers with this key"
                  disabled={!canCheck || !model.trim() || test.isPending}
                  onClick={() => test.mutate(testKey)}
                >
                  {testing && <Loader2 className="size-3.5 animate-spin" />}
                  {testing ? "Testing…" : "Test model"}
                </Button>
              </div>
              {testResult?.ok && (
                <p role="status" className="flex items-center gap-1.5 text-xs text-success" data-testid="model-test-result">
                  <Check className="size-3.5 shrink-0" />
                  <span className="min-w-0 break-all">
                    <span className="font-mono">{testResult.model}</span> answered in {formatLatency(testResult.latencyMs)}
                  </span>
                </p>
              )}
              {testResult && !testResult.ok && (
                <p role="alert" className="text-xs text-destructive" data-testid="model-test-result">
                  Test failed: {testResult.message}
                </p>
              )}
              {checkNote && <p className="text-xs text-muted-foreground">{checkNote}</p>}
              {checkError && (
                <p role="alert" className="text-xs text-destructive">
                  {checkError}
                </p>
              )}
            </div>
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={supportsVision ?? (detectedVision === true)} onCheckedChange={(v) => setSupportsVision(v === true)} />
              <span>
                <span className="inline-flex items-center gap-1.5">
                  Vision
                  {supportsVision === null && detectedVision === true && (
                    <span className="rounded-full bg-primary/15 px-1.5 py-px text-[10px] font-medium text-primary">Auto-detected</span>
                  )}
                </span>
                <span className="block text-xs text-muted-foreground">Can describe images you share in chat so every agent in the room can react to them.</span>
              </span>
            </label>
            {nameAndRole(["companion", "advisor", "specialist"])}
            <div className="space-y-2">
              {field("agent-prompt", "System prompt", <p>Standing instructions for this agent: who it is and how it should answer. Sent with every reply it writes.</p>)}
              <Textarea id="agent-prompt" rows={4} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} placeholder="You are a patient advisor who explains concepts clearly…" aria-describedby="agent-prompt-hint" />
              <p id="agent-prompt-hint" className="text-xs text-muted-foreground">
                Defines this agent's character, persona and instructions when it speaks in a room. You can leave it blank if you only use this agent as a room's Natural orchestrator: AgentRoom then
                uses its own built-in routing prompt.
              </p>
            </div>
            {isLocal ? (
              <>
                <label className="flex cursor-pointer items-start gap-2 text-sm">
                  <Checkbox className="mt-0.5" checked={boardOn} onCheckedChange={(v) => setBoardOn(v === true)} />
                  <span>
                    Can write Blackboard notes
                    <span className="block text-xs text-muted-foreground">Switch it off if your local model cannot handle tools.</span>
                  </span>
                </label>
                {directRoad && <p className="text-xs text-muted-foreground">{LOCAL_DIRECT_NOTE}</p>}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">API agents also write the on-demand Summary of a room.</p>
            )}
          </div>
        )}

        {step === "config" && tab === "mcp" && (
          <div className="space-y-4">
            {nameAndRole(["companion", "advisor", "specialist"])}
            <div className="space-y-2">
              {field(
                "agent-mcp",
                "MCP Server URL",
                <>
                  <p>The https address of the agent's own MCP server. Animates companions use https://mcp.animates.ai/mcp/ followed by the companion's name.</p>
                  <p>After saving, a sign-in window opens where you approve access (OAuth). The agent turns Connected once you do; use Reconnect if it ever needs it again.</p>
                </>,
              )}
              <Input id="agent-mcp" value={mcpUrl} onChange={(e) => {
                const next = e.target.value;
                setMcpUrl(next);
                if (!appearanceTouched) setAppearance(presetAppearance(next));
              }} placeholder="https://mcp.animates.ai/mcp/yuki" className="font-mono text-xs" />
              <p className="text-xs text-muted-foreground">After saving, a window opens where you approve access. The agent turns Connected once you do.</p>
            </div>
          </div>
        )}

        {step === "config" && tab === "external" && (
          <div className="space-y-4">
            {agent && freshToken ? (
              incomingKind === "muse" ? (
                <MuseActivation agentName={name} scope={{ kind: "agent" }} token={freshToken} />
              ) : (
                <TokenReveal token={freshToken} agentName={name} kind={incomingKind === "other" ? "custom" : "grokbot"} />
              )
            ) : (
              <>
                {!agent && (
                  <p className="text-sm text-muted-foreground">
                    For agents such as Grok Bot, Muse or Claude that join rooms themselves. Save it once here, then add it to any number of rooms. It gets one token that works in all
                    of them.
                  </p>
                )}
                {agent && <PublicUrlConfig compact idPrefix="agent-public-url" context="agent" />}
                {nameAndRole(["companion", "advisor", "specialist"])}
                {agent && (
                  <div className="space-y-2" data-testid="incoming-kind-label">
                    <label htmlFor="agent-incoming-kind" className="text-sm font-medium">Incoming agent type</label>
                    <select
                      id="agent-incoming-kind"
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={incomingKind}
                      disabled={!kindKnown}
                      onChange={(e) => {
                        const next = e.target.value as IncomingKind;
                        setIncomingKind(next);
                        setMuse((current) => ({ ...current, isMuse: next === "muse" }));
                      }}
                    >
                      <option value="grokbot">Grok Bot</option>
                      <option value="muse">Muse</option>
                      <option value="other">Other</option>
                    </select>
                    <p className="text-xs text-muted-foreground">
                      Changing the type keeps this agent's token and room memberships.
                      {incomingKind === "muse" && (savedHookUrl || access?.has_webhook_secret)
                        ? " The saved webhook is paused while this agent is Muse and becomes active again if you switch back to Grok Bot or Other."
                        : ""}
                    </p>
                  </div>
                )}
                {incomingKind === "muse" && <MuseFields idPrefix="agent" value={muse} onChange={changeMuse} emailOnly />}
                {showWebhook && agent && (
                  <>
                    <div className="flex items-center gap-1 text-sm font-medium">
                      Webhook
                      <HelpTip label="Token and webhook">
                        <p>Saving creates the agent's token, shown once. The agent sends it to AgentRoom's MCP endpoint to read and write in its rooms.</p>
                        <p>
                          <strong>Webhook URL</strong> (optional): AgentRoom calls it when a message is posted, so the agent does not have to keep checking. <strong>Secret</strong>: sent as a
                          Bearer token so the agent knows the call is genuine. <strong>Trigger</strong>: every message, or only messages that @mention the agent.
                        </p>
                        <p>
                          <strong>Muse email</strong> (only when the agent is Muse, optional): used only to wake Muse when it is not listening to the room. The email does not include the room
                          conversation.
                        </p>
                      </HelpTip>
                    </div>
                    <WebhookFields
                      grokBot={incomingKind === "grokbot"}
                      idPrefix="agent-hook"
                      value={hook}
                      onChange={setHook}
                      secretSet={access?.has_webhook_secret ?? false}
                      clearSecret={clearSecret}
                      onClearSecretChange={setClearSecret}
                    />
                    {incomingKind === "grokbot" && !hook.url.trim() && (
                      <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-200" data-testid="grokbot-webhook-warning">
                        Without a webhook, AgentRoom cannot wake Grok Bot when a message arrives, so it will not reply on its own. You can still save and add the webhook later.
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">With a webhook, the agent is told about new messages in its rooms. Without one, it reads them when it checks in.</p>
                    <p className="text-xs text-muted-foreground">
                      When AgentRoom calls the agent's webhook, the JSON includes <code>mcp_endpoint</code> when AgentRoom has an External access URL, either saved in the app or set as <code>PUBLIC_URL</code>. That is the MCP address to reply to. If{" "}
                      <code>mcp_endpoint</code> is absent, AgentRoom has no External access URL, neither saved in the app nor set as <code>PUBLIC_URL</code>. The webhook never contains the API token; the token is still given separately.
                    </p>
                  </>
                )}
                {agent && access && incomingKind === "muse" && (
                  <MuseActivation
                    agentName={name}
                    scope={{ kind: "agent" }}
                    token={null}
                    regenerateAction={
                      <RegenerateExternalAgentToken agentId={agent.id} agentName={agent.name} onToken={setFreshToken} />
                    }
                  />
                )}
                {agent && access && (
                  <ExternalAgentAccess
                    agentId={agent.id}
                    agentName={agent.name}
                    access={access}
                    onToken={setFreshToken}
                    hideWebhook={!showWebhook}
                    hideRegenerate={incomingKind === "muse"}
                  />
                )}
              </>
            )}
          </div>
        )}

        {step === "ts-install" && <IncomingAccessStep screen="install" mode={accessMode} onModeChange={setAccessMode} />}
        {step === "ts-serve" && <IncomingAccessStep screen="serve" mode={accessMode} onModeChange={setAccessMode} />}
        {step === "connect" && createdId && (
          <ConnectAgentStep
            agentId={createdId}
            agentName={name}
            isMuse={incomingKind === "muse"}
            kind={incomingKind === "other" ? "custom" : "grokbot"}
            token={freshToken}
            hook={hook}
            onHookChange={setHook}
            savedHook={hookSaved}
            onHookSaved={(next) => setHookSaved(next)}
            clearSecret={clearSecret}
            onClearSecretChange={setClearSecret}
            details={{ name, role, avatar, accentColor: accent, isMuse: incomingKind === "muse", museEmail: incomingKind === "muse" ? muse.email.trim() || null : null, incomingKind }}
            saveBeforeDoneRef={saveBeforeDoneRef}
          />
        )}

        {step === "type" ? (
          <DialogFooter>
            <Button className="gap-1.5" onClick={() => setStep(tab === "openai" ? "provider" : isLocal ? "connection" : isExternal ? "ts-install" : "config")}>
              Continue <ArrowRight className="size-4" />
            </Button>
          </DialogFooter>
        ) : step === "ts-install" ? (
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="ghost" className="gap-1.5" onClick={() => setStep("type")}>
              <ArrowLeft className="size-4" /> Back
            </Button>
            <Button className="gap-1.5" onClick={() => setStep("ts-serve")}>
              Continue <ArrowRight className="size-4" />
            </Button>
          </DialogFooter>
        ) : step === "ts-serve" ? (
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="ghost" className="gap-1.5" onClick={() => setStep("ts-install")}>
              <ArrowLeft className="size-4" /> Back
            </Button>
            <div className="flex items-center gap-3">
              {!addressReady && (
                <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setStep("config")}>
                  Skip for now
                </button>
              )}
              <Button className="gap-1.5" disabled={!addressReady} onClick={() => setStep("config")}>
                Continue <ArrowRight className="size-4" />
              </Button>
            </div>
          </DialogFooter>
        ) : step === "connect" ? (
          <DialogFooter className="gap-2 sm:justify-between">
            <Button variant="ghost" className="gap-1.5" onClick={() => setStep("config")}>
              <ArrowLeft className="size-4" /> Back
            </Button>
            <Button
              disabled={finishing}
              onClick={async () => {
                setFinishing(true);
                const ok = saveBeforeDoneRef.current ? await saveBeforeDoneRef.current() : true;
                setFinishing(false);
                if (ok) {
                  toast.success(`${name} saved`);
                  onOpenChange(false);
                }
              }}
            >
              {finishing ? "Saving…" : "Done"}
            </Button>
          </DialogFooter>
        ) : step === "provider" || step === "connection" ? (
          <DialogFooter className="gap-2 sm:justify-between">
            <div className="flex gap-2">
              {(isLocal ? !agent : step === "connection" || !agent) && (
                <Button variant="ghost" className="gap-1.5" onClick={() => setStep(step === "connection" && !isLocal ? "provider" : "type")}>
                  <ArrowLeft className="size-4" /> Back
                </Button>
              )}
            </div>
            {step === "provider" ? (
              <Button className="gap-1.5" onClick={() => setStep("connection")}>
                Continue <ArrowRight className="size-4" />
              </Button>
            ) : (
              // A new agent's key is checked first; editing may go on with the saved key, and an unreachable service may be skipped.
              (agent || canSkipCheck) && (
                <Button
                  variant="outline"
                  className="gap-1.5"
                  disabled={isLocal ? !localUrlOk : !baseUrl.trim().startsWith("https://")}
                  onClick={() => {
                    if (!models) setManualModel(true);
                    setCheckError(null);
                    setStep("config");
                  }}
                >
                  {agent ? "Continue" : "Continue without the list"} <ArrowRight className="size-4" />
                </Button>
              )
            )}
          </DialogFooter>
        ) : freshToken && agent ? (
          <DialogFooter>
            <Button onClick={() => onOpenChange(false)}>Done</Button>
          </DialogFooter>
        ) : (
          <DialogFooter className="gap-2 sm:justify-between">
            <div className="flex gap-2">
              {(!agent || tab === "openai" || isLocal) && (
                <Button variant="ghost" className="gap-1.5" onClick={() => setStep(tab === "openai" || isLocal ? "connection" : isExternal && !agent ? "ts-serve" : "type")}>
                  <ArrowLeft className="size-4" /> {agent ? "Connection" : "Back"}
                </Button>
              )}
              {agent && (
                <DeleteAgentDialog
                  agentId={agent.id}
                  agent={agent}
                  onDeleted={() => onOpenChange(false)}
                  trigger={
                    <Button variant="ghost" className="text-destructive hover:text-destructive">
                      Delete
                    </Button>
                  }
                />
              )}
              {agent?.connector === "mcp_remote" && (
                <Button
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false);
                    onConnect(agent.id);
                  }}
                >
                  {agent.status === "connected" ? "Reconnect" : "Connect"}
                </Button>
              )}
            </div>
            <Button disabled={!valid || mutation.isPending} onClick={() => mutation.mutate()}>
              {mutation.isPending ? "Saving…" : isMcp && !agent ? "Save & connect" : isExternal && !agent ? (createdId ? "Save & continue" : "Save & create token") : "Save"}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
