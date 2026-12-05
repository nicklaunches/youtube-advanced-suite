"use client";

import { ChevronsUpDownIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { IconTile } from "@/components/vellum/icon-tile";
import { useDemo } from "@/hooks/use-api";
import { useChannel } from "@/hooks/use-channel";
import { type Channel, enc } from "@/lib/api";
import { channelInitials, channelKey, channelName, channelSwitchHref } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { AddChannelDialog } from "./command-dialog";

export { channelInitials };

/** The channel's picture as the local server serves it, or null when none is stored. */
export function avatarSrc(channel: Channel): string | null {
  return channel.avatarVersion ? `/api/channels/${enc(channel.id)}/avatar?v=${enc(channel.avatarVersion)}` : null;
}

const AVATAR_SIZE = { sm: 24, default: 32 } as const;

/**
 * A round channel picture, decorative next to the visible name. Without a stored picture, or when it fails to load,
 * the channel's initials on a brand tile take its place at the same size.
 */
export function ChannelAvatar({
  channel,
  size = "default",
  className,
}: {
  channel: Channel;
  size?: keyof typeof AVATAR_SIZE;
  className?: string;
}) {
  const src = avatarSrc(channel);
  const [failed, setFailed] = useState<string | null>(null);
  const box = size === "sm" ? "size-6" : "size-8";
  if (src && failed !== src)
    return (
      // biome-ignore lint/performance/noImgElement: a static export serves the picture from the local API as it is.
      <img
        src={src}
        alt=""
        width={AVATAR_SIZE[size]}
        height={AVATAR_SIZE[size]}
        decoding="async"
        data-slot="channel-avatar"
        className={cn("shrink-0 rounded-full bg-inset object-cover", box, className)}
        onError={() => setFailed(src)}
      />
    );
  return (
    <IconTile
      data-slot="channel-avatar"
      className={cn(
        "rounded-full font-display font-semibold tracking-tight",
        box,
        size === "sm" ? "text-[0.625rem]" : "text-xs",
        className,
      )}
    >
      {channelInitials(channelName(channel))}
    </IconTile>
  );
}

const slot =
  "flex h-10 max-w-full min-w-0 items-center gap-2.5 rounded-full py-1 pr-3 pl-1 font-display text-base font-semibold tracking-tight outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:text-lg";

const nameClass = "min-w-0 truncate max-w-[9.5rem] min-[400px]:max-w-[12rem] sm:max-w-[16rem] lg:max-w-[22rem]";

/** Placeholder of the same size while the channel list is on its way (also the pre-rendered markup). */
export function ChannelBrandFallback() {
  return (
    <div className="flex h-10 items-center gap-2.5 pl-1" aria-hidden="true">
      <Skeleton className="size-8 rounded-full" />
      <Skeleton className="h-5 w-32 rounded-full" />
    </div>
  );
}

const chevron =
  "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:bg-accent";

/** The product name while no channel is stored, with the same small menu holding "Add a channel...". */
function ProductBrand({ href }: { href: string }) {
  const [adding, setAdding] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex min-w-0 max-w-full items-center">
      <Link href={href} className={cn(slot, "hover:bg-accent")}>
        <svg viewBox="0 0 64 64" className="size-8 shrink-0" aria-hidden="true">
          <rect x="2" y="11" width="60" height="42" rx="12" fill="#FF0033" />
          <polyline
            points="18,41 26,32 32,36 45,23"
            fill="none"
            stroke="#fff"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="45" cy="23" r="3.2" fill="#fff" />
        </svg>
        plaudo-yt
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger ref={trigger} className={chevron} title="Channels" aria-label="plaudo-yt, channel menu">
          <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-[min(20rem,calc(100vw-1.5rem))]" align="start">
          <DropdownMenuLabel className="text-xs text-muted-foreground">No channel yet</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setAdding(true)}>
            <PlusIcon className="text-muted-foreground" aria-hidden="true" />
            Add a channel...
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AddChannelDialog open={adding} onOpenChange={setAdding} returnFocus={() => trigger.current?.focus()} />
    </div>
  );
}

/**
 * The top-left brand slot: the current channel's picture and name. With several channels it opens the channel list
 * (the view stays; video, comparison and snapshot parameters are dropped); with one it links to the overview and a
 * small button beside it opens the same list. The list ends with "Add a channel...", which opens a dialog with the
 * Add a channel button and the terminal commands; with none yet the slot shows the product name and the same menu.
 */
export function ChannelBrand({ homeHref }: { homeHref: string }) {
  const { channels, channel, loading } = useChannel();
  const pathname = usePathname();
  const search = useSearchParams();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const demo = useDemo();

  if (loading && !channel) return <ChannelBrandFallback />;
  if (!channel) return <ProductBrand href={homeHref} />;

  const name = channelName(channel);
  const several = channels.length > 1;

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={trigger}
        className={several ? cn(slot, "cursor-pointer hover:bg-accent data-[state=open]:bg-accent") : chevron}
        title={several ? name : "Channels"}
        aria-label={several ? `Channel: ${name}, switch channel` : `Channel: ${name}, channel menu`}
      >
        {several ? (
          <>
            <ChannelAvatar channel={channel} />
            <span className={nameClass}>{name}</span>
          </>
        ) : null}
        <ChevronsUpDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-[min(20rem,calc(100vw-1.5rem))]" align="start">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          {several ? "Channels" : "Channel"}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={channelKey(channel)}
          onValueChange={(key) => {
            if (key !== channelKey(channel)) router.push(channelSwitchHref(pathname, search, key));
          }}
        >
          {channels.map((c) => {
            const label = channelName(c);
            return (
              <DropdownMenuRadioItem
                key={c.id}
                value={channelKey(c)}
                aria-current={c.id === channel.id ? "true" : undefined}
                title={label}
                className="gap-2.5 py-2"
              >
                <ChannelAvatar channel={c} size="sm" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{label}</span>
                  {c.handle ? <span className="truncate text-xs text-muted-foreground">{c.handle}</span> : null}
                </span>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
        {demo ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setAdding(true)}>
              <PlusIcon className="text-muted-foreground" aria-hidden="true" />
              Add a channel...
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      {several ? (
        menu
      ) : (
        <div className="flex min-w-0 max-w-full items-center">
          <Link href={homeHref} className={cn(slot, "hover:bg-accent")} title={name} aria-label={`${name}: Overview`}>
            <ChannelAvatar channel={channel} />
            <span className={nameClass}>{name}</span>
          </Link>
          {menu}
        </div>
      )}
      <AddChannelDialog open={adding} onOpenChange={setAdding} returnFocus={() => trigger.current?.focus()} />
    </>
  );
}
