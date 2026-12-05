import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const iconTileVariants = cva(
  "inline-flex shrink-0 items-center justify-center rounded-sm [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        brand: "bg-brand text-brand-foreground",
        success: "bg-success text-success-foreground",
        warning: "bg-warning text-warning-foreground",
        danger: "bg-danger text-danger-foreground",
        info: "bg-info text-info-foreground",
        neutral: "bg-inset text-inset-foreground",
      },
      size: {
        sm: "size-8 [&_svg:not([class*='size-'])]:size-4",
        default: "size-10 [&_svg:not([class*='size-'])]:size-5",
        lg: "size-12 [&_svg:not([class*='size-'])]:size-6",
      },
    },
    defaultVariants: { tone: "brand", size: "default" },
  },
);

export interface IconTileProps extends ComponentProps<"span">, VariantProps<typeof iconTileVariants> {
  /** Names the icon for assistive technology; without it the tile is decorative and hidden from it. */
  label?: string;
}

/** A coloured rounded square that carries one icon, for stat tiles, list rows and the brand mark. */
export function IconTile({ tone, size, label, className, ...props }: IconTileProps) {
  return (
    <span
      data-slot="icon-tile"
      data-tone={tone ?? "brand"}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      className={cn(iconTileVariants({ tone, size }), className)}
      {...props}
    />
  );
}
