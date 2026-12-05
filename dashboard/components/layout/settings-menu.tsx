"use client";

import {
  CheckIcon,
  DownloadIcon,
  EyeOffIcon,
  InfoIcon,
  KeyRoundIcon,
  MonitorIcon,
  MoonIcon,
  PlugIcon,
  SettingsIcon,
  SunIcon,
  TimerIcon,
} from "lucide-react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHealth } from "@/hooks/use-api";
import { useCapturePreset } from "@/hooks/use-capture-preset";
import { runDeps, useCanSignIn } from "@/hooks/use-capture-run";
import { useChannel } from "@/hooks/use-channel";
import { useHideNames } from "@/hooks/use-hide-names";
import { useTheme } from "@/hooks/use-theme";
import { putJson } from "@/lib/api";
import { AUTO_CAPTURE_CHOICES, AUTO_CAPTURE_NOTE, autoCaptureLock, saveAutoCapture } from "@/lib/auto-capture";
import { PRESETS } from "@/lib/capture";
import { claudeCodeCommand, GLOBAL_LAUNCH, launchOf, mcpServersJson } from "@/lib/mcp";
import { channelKey } from "@/lib/nav";
import type { ThemeMode } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { CommandDialog } from "./command-dialog";
import { SignInButton } from "./sign-in-button";

const MODES: { mode: ThemeMode; label: string; Icon: typeof SunIcon }[] = [
  { mode: "light", label: "Light", Icon: SunIcon },
  { mode: "dark", label: "Dark", Icon: MoonIcon },
  { mode: "system", label: "System", Icon: MonitorIcon },
];

type Topic = "sessions" | "export" | "mcp";

const segment =
  "relative flex h-8 flex-1 cursor-default items-center justify-center gap-1.5 rounded-full px-2 text-xs font-medium text-muted-foreground outline-none select-none data-[highlighted]:text-foreground data-[highlighted]:ring-[3px] data-[highlighted]:ring-ring/50 data-[state=checked]:bg-card data-[state=checked]:text-card-foreground data-[state=checked]:shadow-control forced-colors:data-[state=checked]:outline-2 forced-colors:data-[state=checked]:outline-[Highlight] [&_svg]:size-3.5 [&_svg]:shrink-0";

/** Light, dark or system as a segmented control inside the menu; arrow keys move through it like any menu item. */
function AppearanceSegments() {
  const { mode, setMode } = useTheme();
  return (
    <DropdownMenuPrimitive.RadioGroup
      value={mode}
      onValueChange={(v) => setMode(v as ThemeMode)}
      aria-label="Appearance"
      className="mx-1 mb-1 flex gap-1 rounded-full bg-inset p-1"
    >
      {MODES.map(({ mode: m, label, Icon }) => (
        <DropdownMenuPrimitive.RadioItem key={m} value={m} className={segment} onSelect={(e) => e.preventDefault()}>
          <Icon aria-hidden="true" />
          {label}
        </DropdownMenuPrimitive.RadioItem>
      ))}
    </DropdownMenuPrimitive.RadioGroup>
  );
}

const itemIcon = "text-muted-foreground";

/**
 * The Auto-capture interval as the server reports it, a setter that saves it through the server, and why it cannot be
 * changed from the page (null when it can). Null without a server that has the setting.
 */
function useAutoCapture() {
  const health = useHealth();
  const [saving, setSaving] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const setting = health?.autoCapture;
  if (!setting) return null;
  const lock = autoCaptureLock({
    settingsDashboard: health?.settings?.dashboard === true,
    disabledByServer: setting.disabledByServer,
  });
  const value = saving ?? setting.everyHours;
  const save = (hours: number) => {
    if (lock || hours === setting.everyHours) return;
    setSaving(hours);
    setError(null);
    saveAutoCapture({ ...runDeps, putJson }, hours).then(
      () => setSaving(null),
      (e: Error) => {
        setSaving(null);
        setError(`Not saved: ${e.message}`);
      },
    );
  };
  return { value, save, lock, error };
}

/** The note under the Auto-capture choices: what it does, why it is locked, or why the last change was not saved. */
function AutoCaptureNote({
  lock,
  error,
  className,
}: {
  lock: string | null;
  error: string | null;
  className?: string;
}) {
  return (
    <p className={cn("m-0 text-xs text-muted-foreground", className)} role={error ? "alert" : undefined}>
      {error ?? lock ?? AUTO_CAPTURE_NOTE}
    </p>
  );
}

const listRow =
  "flex h-11 w-full cursor-pointer items-center gap-3 rounded-sm px-3 text-left text-sm font-medium text-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:shrink-0";

function ListGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="m-0 px-1 text-xs leading-4 font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

/**
 * Settings at the top right: appearance, the default capture preset, the Auto-capture interval, whether commenter names show, the Sign in
 * button where the server offers it, the terminal commands for the session and exporting data (the page never types into the sign-in window), and the snippets that connect an AI client over MCP.
 */
export function SettingsMenu({ className, variant = "menu" }: { className?: string; variant?: "menu" | "list" }) {
  const { channel } = useChannel();
  const [preset, setPreset] = useCapturePreset();
  const [hideNames, setHideNames] = useHideNames();
  const health = useHealth();
  const canSignIn = useCanSignIn(channel?.id ?? null) === true;
  const theme = useTheme();
  const [topic, setTopic] = useState<Topic | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const key = channel ? channelKey(channel) : "<channel>";
  const returnFocus = variant === "menu" ? () => trigger.current?.focus() : undefined;
  const close = (open: boolean) => {
    if (!open) setTopic(null);
  };
  const mcp = launchOf(health);
  const auto = useAutoCapture();

  const dialogs = (
    <>
      <CommandDialog
        open={topic === "sessions"}
        onOpenChange={close}
        returnFocus={returnFocus}
        title="Sign-in and sessions"
        description={
          canSignIn
            ? "You sign in to Google by hand in the tool's own Chrome window for this channel's profile. The dashboard never asks for a password and never shows the saved session."
            : "You sign in to Google in the tool's own Chrome window, started from a terminal. The dashboard never asks for a password and never shows the saved session."
        }
        lead={
          canSignIn && channel ? (
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="m-0 text-xs leading-4 font-medium text-muted-foreground">
                Sign in again or refresh the session
              </p>
              <SignInButton channelId={channel.id} />
            </div>
          ) : null
        }
        commands={[
          ...(canSignIn ? [] : [{ label: "Sign in again or refresh the session", command: "plaudo-yt login" }]),
          { label: "Check Chrome, the sign-in and the database", command: "plaudo-yt doctor" },
          { label: "Delete the saved session", command: "plaudo-yt logout" },
        ]}
      >
        <p className={cn("m-0 text-xs text-muted-foreground")}>
          Add <code className="font-mono">--profile &lt;name&gt;</code> for a channel that uses its own profile.
        </p>
      </CommandDialog>

      <CommandDialog
        open={topic === "export"}
        onOpenChange={close}
        returnFocus={returnFocus}
        title="Export data"
        description="Every table on these pages has a Download CSV button. For whole tables or flattened views, export from a terminal as CSV, JSON or NDJSON."
        commands={[
          { label: "This channel's videos", command: `plaudo-yt export --view videos --channel ${key} --out exports/` },
          {
            label: "Daily numbers",
            command: `plaudo-yt export --view daily --channel ${key} --format json --out exports/`,
          },
          { label: "Every option", command: "plaudo-yt export --help" },
        ]}
      />

      <CommandDialog
        open={topic === "mcp"}
        onOpenChange={close}
        returnFocus={returnFocus}
        wide
        title="Connect your AI (MCP)"
        description="An AI assistant such as Claude Code, Claude Desktop or Cursor can read this dashboard's data from your computer. It is read-only: it cannot start a capture, sign in or change anything, and nothing leaves your machine through this connection. What the tools return is sent by your AI client to its model provider, like the rest of your chat."
        commands={[
          { label: "Claude Code: run once in a terminal", command: claudeCodeCommand(mcp.launch) },
          {
            label: "Claude Desktop, Cursor and other clients: add to the MCP settings file",
            command: mcpServersJson(mcp.launch),
            block: true,
          },
        ]}
      >
        <div className="flex flex-col gap-2 text-xs text-muted-foreground">
          {mcp.known ? null : (
            <p className="m-0">
              With plaudo-yt installed globally, the command is{" "}
              <code className="font-mono">{[GLOBAL_LAUNCH.command, ...GLOBAL_LAUNCH.args].join(" ")}</code> instead of{" "}
              <code className="font-mono">npx -y plaudo-yt mcp</code>.
            </p>
          )}
          <p className="m-0">Ask it: which videos grew most in the last 28 days?</p>
        </div>
      </CommandDialog>
    </>
  );

  if (variant === "list")
    return (
      <div className="flex flex-col gap-4">
        <ListGroup title="Appearance">
          <fieldset className="m-0 flex min-w-0 gap-1 rounded-full border-0 bg-inset p-1">
            <legend className="sr-only">Appearance</legend>
            {MODES.map(({ mode: m, label, Icon }) => (
              <button
                key={m}
                type="button"
                aria-pressed={theme.mode === m}
                onClick={() => theme.setMode(m)}
                className={cn(
                  segment,
                  "cursor-pointer aria-pressed:bg-card aria-pressed:text-card-foreground aria-pressed:shadow-control focus-visible:ring-[3px] focus-visible:ring-ring/50",
                )}
              >
                <Icon aria-hidden="true" />
                {label}
              </button>
            ))}
          </fieldset>
        </ListGroup>
        <ListGroup title="Capture default">
          <fieldset className="m-0 flex min-w-0 gap-1 rounded-full border-0 bg-inset p-1">
            <legend className="sr-only">Capture default</legend>
            {PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                aria-pressed={(preset ?? "quick") === p.name}
                onClick={() => setPreset(p.name)}
                className={cn(
                  segment,
                  "cursor-pointer aria-pressed:bg-card aria-pressed:text-card-foreground aria-pressed:shadow-control focus-visible:ring-[3px] focus-visible:ring-ring/50",
                )}
              >
                {p.label}
              </button>
            ))}
          </fieldset>
        </ListGroup>
        {auto ? (
          <ListGroup title="Auto-capture">
            <fieldset
              className="m-0 grid min-w-0 grid-cols-2 gap-1 rounded-xl border-0 bg-inset p-1"
              disabled={auto.lock !== null}
            >
              <legend className="sr-only">Auto-capture</legend>
              {AUTO_CAPTURE_CHOICES.map((c) => (
                <button
                  key={c.hours}
                  type="button"
                  aria-pressed={auto.value === c.hours}
                  onClick={() => auto.save(c.hours)}
                  className={cn(
                    segment,
                    "cursor-pointer aria-pressed:bg-card aria-pressed:text-card-foreground aria-pressed:shadow-control focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60",
                  )}
                >
                  {c.label}
                </button>
              ))}
            </fieldset>
            <AutoCaptureNote lock={auto.lock} error={auto.error} className="px-1" />
          </ListGroup>
        ) : null}
        <ListGroup title="Comments">
          <button
            type="button"
            aria-pressed={hideNames}
            onClick={() => setHideNames(!hideNames)}
            className={cn(listRow, "aria-pressed:bg-accent")}
          >
            <EyeOffIcon className={itemIcon} aria-hidden="true" />
            Hide commenter names
            {hideNames ? <CheckIcon className="ml-auto" aria-hidden="true" /> : null}
          </button>
        </ListGroup>
        <div className="flex flex-col gap-1">
          <button type="button" className={listRow} onClick={() => setTopic("sessions")}>
            <KeyRoundIcon className={itemIcon} aria-hidden="true" />
            Sign-in and sessions...
          </button>
          <button type="button" className={listRow} onClick={() => setTopic("export")}>
            <DownloadIcon className={itemIcon} aria-hidden="true" />
            Export data...
          </button>
          <button type="button" className={listRow} onClick={() => setTopic("mcp")}>
            <PlugIcon className={itemIcon} aria-hidden="true" />
            Connect your AI (MCP)...
          </button>
        </div>
        <p className="m-0 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <InfoIcon className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">
            {health?.demo ? "Demo data, " : ""}youtube-advanced-suite {health ? health.version : ""}
          </span>
        </p>
        {dialogs}
      </div>
    );

  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} variant="outline" size="icon" aria-label="Settings" className={className}>
                <SettingsIcon aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>Settings</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-[min(18rem,calc(100vw-1.5rem))]">
          <DropdownMenuLabel className="text-xs text-muted-foreground">Appearance</DropdownMenuLabel>
          <AppearanceSegments />

          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">Capture default</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={preset ?? "quick"} onValueChange={setPreset}>
            {PRESETS.map((p) => (
              <DropdownMenuRadioItem key={p.name} value={p.name} onSelect={(e) => e.preventDefault()}>
                {p.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>

          {auto ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <TimerIcon className="size-3.5" aria-hidden="true" />
                Auto-capture
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup value={String(auto.value)} onValueChange={(v) => auto.save(Number(v))}>
                {AUTO_CAPTURE_CHOICES.map((c) => (
                  <DropdownMenuRadioItem
                    key={c.hours}
                    value={String(c.hours)}
                    disabled={auto.lock !== null}
                    onSelect={(e) => e.preventDefault()}
                  >
                    {c.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <AutoCaptureNote lock={auto.lock} error={auto.error} className="px-2 pt-0.5 pb-1.5" />
            </>
          ) : null}

          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">Comments</DropdownMenuLabel>
          <DropdownMenuCheckboxItem
            checked={hideNames}
            onCheckedChange={(on) => setHideNames(on === true)}
            onSelect={(e) => e.preventDefault()}
          >
            Hide commenter names
          </DropdownMenuCheckboxItem>

          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem onSelect={() => setTopic("sessions")}>
              <KeyRoundIcon className={itemIcon} aria-hidden="true" />
              Sign-in and sessions...
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setTopic("export")}>
              <DownloadIcon className={itemIcon} aria-hidden="true" />
              Export data...
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setTopic("mcp")}>
              <PlugIcon className={itemIcon} aria-hidden="true" />
              Connect your AI (MCP)...
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />
          <div className="flex min-w-0 items-center gap-2 px-2 py-1.5 text-xs text-muted-foreground">
            <InfoIcon className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">
              {health?.demo ? "Demo data, " : ""}youtube-advanced-suite {health ? health.version : ""}
            </span>
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      {dialogs}
    </>
  );
}
