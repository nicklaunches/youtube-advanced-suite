"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCanAddChannel } from "@/hooks/use-capture-run";
import { AddChannelFlow } from "./add-channel";
import { CopyCommand } from "./copy-command";

export interface Command {
  label: string;
  command: string;
  /** Keeps the line breaks, for a JSON block. */
  block?: boolean;
}

export function CommandDialog({
  open,
  onOpenChange,
  title,
  description,
  commands,
  lead,
  children,
  returnFocus,
  wide = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  commands: Command[];
  /** Shown before the commands, for a step the page can take itself. */
  lead?: ReactNode;
  children?: ReactNode;
  returnFocus?: () => void;
  wide?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={wide ? "sm:max-w-lg" : "sm:max-w-md"}
        onCloseAutoFocus={(e) => {
          if (!returnFocus) return;
          e.preventDefault();
          returnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {lead}
          {commands.map((c) => (
            <CopyCommand key={c.command} command={c.command} label={c.label} block={c.block} />
          ))}
        </div>
        {children}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Close</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Adding a channel, opened from the channel switcher: the Add a channel button where the server offers it (the notice
 * if needed, the sign-in on a new profile, then a Quick capture), and the terminal commands below it.
 */
export function AddChannelDialog({
  open,
  onOpenChange,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus?: () => void;
}) {
  const can = useCanAddChannel() === true;
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      returnFocus={returnFocus}
      title="Add a channel"
      description={
        can
          ? "Each channel gets a Chrome profile of its own. Sign in to the channel in the window the button opens; it shows up here once you are signed in, and a Quick capture starts."
          : "Each channel works best with a profile of its own. Sign in to the other channel in the window this opens; it shows up here once you are signed in."
      }
      lead={can ? <AddChannelFlow label="Add a channel" /> : null}
      commands={[
        {
          label: can ? "Or in a terminal: sign in with a new profile" : "Sign in with a new profile",
          command: "plaudo-yt login --profile <name> --alias <name>",
        },
        { label: "Then capture it", command: "plaudo-yt capture --channel <name>" },
      ]}
    />
  );
}
