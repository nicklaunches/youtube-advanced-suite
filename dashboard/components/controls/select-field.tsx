"use client";

import type { LucideIcon } from "lucide-react";
import { useId } from "react";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { ControlField } from "./control-field";

export interface SelectFieldProps {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  /** A small icon at the start of the pill, such as a calendar for a capture or a period. */
  icon?: LucideIcon;
  className?: string;
}

/**
 * A native select with its caption above it, for a page's title row or a filter row inside a card (a period, a capture,
 * a video); a card header uses the chip picker or the combobox select instead. Radix Select is always modal and injects
 * style elements that the server's CSP refuses.
 */
export function SelectField({ label, value, options, onChange, icon: Icon, className }: SelectFieldProps) {
  const id = useId();
  return (
    <ControlField label={label} htmlFor={id} {...(className ? { className } : {})}>
      <div className="relative w-fit max-w-full">
        {Icon ? (
          <Icon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 z-10 size-4 -translate-y-1/2 text-muted-foreground"
          />
        ) : null}
        <NativeSelect
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn("max-w-64 font-medium", Icon && "pl-9")}
        >
          {options.map((o) => (
            <NativeSelectOption key={o.value} value={o.value}>
              {o.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
    </ControlField>
  );
}
