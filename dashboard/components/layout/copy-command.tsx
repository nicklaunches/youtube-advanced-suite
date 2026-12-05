"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** A terminal command in a code box with a copy button that says when it copied. `block` keeps line breaks (JSON). */
export function CopyCommand({
  command,
  label,
  className,
  block = false,
}: {
  command: string;
  label?: string;
  className?: string;
  block?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const code = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      const el = code.current;
      if (!el) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      return;
    }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {label ? <p className="m-0 text-xs leading-4 font-medium text-muted-foreground">{label}</p> : null}
      <div
        className={cn(
          "flex min-w-0 gap-2 rounded-sm bg-inset py-1.5 pr-1.5 pl-3",
          block ? "items-start" : "items-center",
        )}
      >
        <code
          ref={code}
          className={cn(
            "min-w-0 flex-1 overflow-x-auto pb-1 font-mono text-xs select-all",
            block ? "py-1 whitespace-pre" : "whitespace-nowrap",
          )}
        >
          {command}
        </code>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={copy}
          aria-label={copied ? "Copied" : `Copy ${label ? label.toLowerCase() : "command"}`}
        >
          {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
        </Button>
        <span role="status" aria-live="polite" className="sr-only">
          {copied ? "Copied to the clipboard" : ""}
        </span>
      </div>
    </div>
  );
}
