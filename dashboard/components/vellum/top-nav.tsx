"use client";

import { MenuIcon } from "lucide-react";
import { type ComponentType, type ElementType, type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

export interface TopNavItem {
  href: string;
  label: string;
  /** The page the user is on; the tab gets `aria-current="page"`. */
  current?: boolean;
  /** Shown before the label in the phone menu. */
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
}

export interface TopNavProps {
  /** The product mark at the left, usually a link home. */
  brand: ReactNode;
  items: TopNavItem[];
  /** Controls at the right; hide the ones that live in `sheetContent` below `md` with responsive classes. */
  actions?: ReactNode;
  /** Shown beside the tabs while they sit on their own row (from `md` to `2xl`). */
  meta?: ReactNode;
  /** Extra content in the phone menu, under the links. */
  sheetContent?: ReactNode;
  /** A row under the bar, such as a breadcrumb on drill-down pages. */
  children?: ReactNode;
  /** The link element, for example a router's link component; defaults to `a`. */
  linkComponent?: ElementType;
  /** Accessible name of the navigation landmark. */
  label?: string;
  /**
   * `track`: the tabs sit in a raised pill track, the active one filled with the primary colour; from `2xl` one row.
   * `flat`: the tabs follow the brand without a track, the active one a raised card-coloured pill; one row from `lg`.
   */
  variant?: "track" | "flat";
  className?: string;
}

const tab =
  "inline-flex h-9 items-center rounded-full px-4 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-offset-0 aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground aria-[current=page]:shadow-control";

const flatTab =
  "inline-flex h-9 items-center rounded-full px-3.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current=page]:bg-card aria-[current=page]:text-card-foreground aria-[current=page]:shadow-control aria-[current=page]:ring-1 aria-[current=page]:ring-border";

const row =
  "flex h-11 items-center gap-3 rounded-sm px-3 text-sm font-medium text-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground [&_svg]:size-4 [&_svg]:shrink-0";

/**
 * The app bar: brand, the views as tabs and actions on the right. With the `track` variant it is one row from `2xl`
 * with the tabs centred, and from `md` the tabs take a second row. With `flat` the tabs follow the brand and the bar is
 * one row from `lg`, the tabs on a second row from `md`. On phones the tabs move into a sheet opened by the menu
 * button, with `sheetContent` under them.
 */
export function TopNav({
  brand,
  items,
  actions,
  meta,
  sheetContent,
  children,
  linkComponent: Link = "a",
  label = "Main",
  variant = "track",
  className,
}: TopNavProps) {
  const [open, setOpen] = useState(false);
  const flat = variant === "flat";
  return (
    <header
      data-slot="top-nav"
      data-variant={variant}
      className={cn("flex w-full min-w-0 flex-col gap-3 px-3 pt-3 pb-2 sm:px-4 md:px-6 md:pt-5", className)}
    >
      <div
        className={cn(
          "flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-3",
          flat && "lg:flex-nowrap lg:gap-x-5",
        )}
      >
        <div className={cn("order-1 flex min-w-0 shrink items-center", flat && "lg:max-w-[16rem] xl:max-w-[22rem]")}>
          {brand}
        </div>
        <div
          className={cn(
            "order-2 ml-auto flex min-w-0 shrink-0 items-center gap-2",
            flat ? "lg:order-3" : "2xl:order-3 2xl:ml-0",
          )}
        >
          {actions}
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="outline" size="icon" className="md:hidden" aria-label="Open menu">
                <MenuIcon aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[min(20rem,85vw)] gap-2 sm:rounded-r-xl">
              <SheetHeader className="pb-0">
                <SheetTitle className="font-display">Menu</SheetTitle>
                <SheetDescription className="sr-only">Views and settings</SheetDescription>
              </SheetHeader>
              <nav aria-label={label} className="px-3">
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          data-slot="top-nav-link"
                          aria-current={item.current ? "page" : undefined}
                          className={row}
                          onClick={() => setOpen(false)}
                        >
                          {Icon ? <Icon aria-hidden="true" /> : null}
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>
              {sheetContent ? <div className="mt-auto flex flex-col gap-3 border-t p-4">{sheetContent}</div> : null}
            </SheetContent>
          </Sheet>
        </div>
        {flat ? (
          <nav aria-label={label} className="order-3 hidden w-full min-w-0 md:block lg:order-2 lg:w-auto lg:flex-1">
            <ul className="m-0 flex max-w-full list-none items-center gap-1 overflow-x-auto p-0.5 [scrollbar-width:none]">
              {items.map((item) => (
                <li key={item.href} className="shrink-0">
                  <Link
                    href={item.href}
                    data-slot="top-nav-link"
                    aria-current={item.current ? "page" : undefined}
                    className={flatTab}
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : (
          <div className="order-3 hidden w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-2 md:flex 2xl:order-2 2xl:w-auto 2xl:flex-1 2xl:flex-nowrap 2xl:justify-center">
            <nav aria-label={label} className="max-w-full min-w-0">
              <ul className="m-0 flex max-w-full list-none items-center gap-1 overflow-x-auto rounded-full border bg-card p-1 shadow-control [scrollbar-width:none]">
                {items.map((item) => (
                  <li key={item.href} className="shrink-0">
                    <Link
                      href={item.href}
                      data-slot="top-nav-link"
                      aria-current={item.current ? "page" : undefined}
                      className={tab}
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            {meta ? <div className="ml-auto min-w-0 2xl:hidden">{meta}</div> : null}
          </div>
        )}
      </div>
      {children ? <div className="w-full min-w-0 empty:hidden">{children}</div> : null}
    </header>
  );
}
