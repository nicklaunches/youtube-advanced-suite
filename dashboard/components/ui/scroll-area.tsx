"use client"

import * as React from "react"
import { cn } from "cn"

// A native scroll container in place of Radix ScrollArea: its viewport renders a <style> element at runtime, which the
// server's CSP refuses. Same exports and data-slot, native (thin) scrollbars.
function ScrollArea({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="scroll-area"
      className={cn(
        "relative overflow-auto rounded-[inherit] [scrollbar-width:thin] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}

function ScrollBar(_props: {
  className?: string
  orientation?: "vertical" | "horizontal"
}) {
  return null
}

export { ScrollArea, ScrollBar }
