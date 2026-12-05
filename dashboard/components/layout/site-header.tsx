"use client";

import {
  HistoryIcon,
  LayoutDashboardIcon,
  type LucideIcon,
  MessageSquareIcon,
  TrendingDownIcon,
  UsersIcon,
  WaypointsIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { TopNav } from "@/components/vellum/top-nav";
import { useActiveRunWatch } from "@/hooks/use-active-run-watch";
import { useHref } from "@/hooks/use-params";
import { activeView, type SearchLike, VIEWS } from "@/lib/nav";
import { CaptureControl } from "./capture-control";
import { ChannelBrand, ChannelBrandFallback } from "./channel-switcher";
import { GithubLink } from "./github-link";
import { SettingsMenu } from "./settings-menu";

const ICONS: Record<string, LucideIcon> = {
  "/": LayoutDashboardIcon,
  "/traffic": WaypointsIcon,
  "/retention": TrendingDownIcon,
  "/history": HistoryIcon,
  "/audience": UsersIcon,
  "/comments": MessageSquareIcon,
};

/** Mounted once, in the top bar every view shares: follows captures that other processes run. */
function ActiveRunWatch() {
  useActiveRunWatch();
  return null;
}

function Header({ hrefFor, search }: { hrefFor: (path: string) => string; search: SearchLike | null }) {
  const pathname = usePathname();
  const active = activeView(pathname, search);
  const items = VIEWS.map((v) => ({
    href: hrefFor(v.path),
    label: v.label,
    current: v.key === active,
    icon: ICONS[v.path],
  }));
  return (
    <TopNav
      label="Views"
      variant="flat"
      brand={
        <Suspense fallback={<ChannelBrandFallback />}>
          <ChannelBrand homeHref={hrefFor("/")} />
        </Suspense>
      }
      items={items}
      linkComponent={Link}
      actions={
        <>
          <Suspense fallback={null}>
            <ActiveRunWatch />
          </Suspense>
          <Suspense fallback={null}>
            <CaptureControl freshnessClassName="hidden xl:inline" />
          </Suspense>
          <GithubLink className="hidden md:inline-flex" />
          <Suspense fallback={null}>
            <SettingsMenu className="hidden md:inline-flex" />
          </Suspense>
        </>
      }
      sheetContent={
        <Suspense fallback={null}>
          <SettingsMenu variant="list" />
        </Suspense>
      }
    />
  );
}

function HeaderWithParams() {
  const href = useHref();
  const search = useSearchParams();
  return <Header hrefFor={(path) => href(path)} search={search} />;
}

/**
 * The top bar of every view: the channel as the brand, view tabs, capture, the GitHub link and settings. Inside a video the tab of the
 * view it was opened from stays current.
 */
export function SiteHeader() {
  return (
    <Suspense fallback={<Header hrefFor={(path) => path} search={null} />}>
      <HeaderWithParams />
    </Suspense>
  );
}
