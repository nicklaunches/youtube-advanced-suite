"use client"

import * as React from "react"
import type { VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui"

import { toggleVariants } from "@/components/ui/toggle"

const ToggleGroupContext = React.createContext<
  VariantProps<typeof toggleVariants> & {
    spacing?: number
  }
>({
  size: "default",
  variant: "default",
  spacing: 0,
})

function ToggleGroup({
  className,
  variant,
  size,
  spacing = 0,
  children,
  ref,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Root> &
  VariantProps<typeof toggleVariants> & {
    spacing?: number
  }) {
  // --gap is set through the CSSOM: the CSP refuses style attributes in pre-rendered HTML.
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  React.useEffect(() => {
    rootRef.current?.style.setProperty("--gap", String(spacing))
  }, [spacing])
  const setRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      rootRef.current = node
      if (typeof ref === "function") ref(node)
      else if (ref) ref.current = node
    },
    [ref]
  )

  return (
    <ToggleGroupPrimitive.Root
      ref={setRef}
      data-slot="toggle-group"
      data-variant={variant}
      data-size={size}
      data-spacing={spacing}
      className={cn(
        "group/toggle-group flex w-fit items-center gap-[--spacing(var(--gap,0))] rounded-full data-[spacing=0]:data-[variant=outline]:gap-1 data-[spacing=0]:data-[variant=outline]:border data-[spacing=0]:data-[variant=outline]:bg-card data-[spacing=0]:data-[variant=outline]:p-[3px] data-[spacing=0]:data-[variant=outline]:shadow-control",
        className
      )}
      {...props}
    >
      <ToggleGroupContext.Provider value={{ variant, size, spacing }}>
        {children}
      </ToggleGroupContext.Provider>
    </ToggleGroupPrimitive.Root>
  )
}

function ToggleGroupItem({
  className,
  children,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof ToggleGroupPrimitive.Item> &
  VariantProps<typeof toggleVariants>) {
  const context = React.useContext(ToggleGroupContext)

  return (
    <ToggleGroupPrimitive.Item
      data-slot="toggle-group-item"
      data-variant={context.variant || variant}
      data-size={context.size || size}
      data-spacing={context.spacing}
      className={cn(
        toggleVariants({
          variant: context.variant || variant,
          size: context.size || size,
        }),
        "w-auto min-w-0 shrink-0 px-3 focus:z-10 focus-visible:z-10",
        "data-[spacing=0]:data-[variant=outline]:h-7 data-[spacing=0]:data-[variant=outline]:border-0 data-[spacing=0]:data-[variant=outline]:bg-transparent data-[spacing=0]:data-[variant=outline]:shadow-none data-[spacing=0]:data-[variant=outline]:data-[state=on]:bg-primary data-[spacing=0]:data-[variant=outline]:data-[state=on]:shadow-control data-[spacing=0]:data-[variant=default]:rounded-none data-[spacing=0]:data-[variant=default]:first:rounded-l-full data-[spacing=0]:data-[variant=default]:last:rounded-r-full",
        className
      )}
      {...props}
    >
      {children}
    </ToggleGroupPrimitive.Item>
  )
}

export { ToggleGroup, ToggleGroupItem }
