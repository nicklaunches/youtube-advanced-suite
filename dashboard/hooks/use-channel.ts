"use client";

import { useEffect, useMemo, useState } from "react";
import type { Channel } from "@/lib/api";
import { CHANNEL_STORAGE_KEY } from "@/lib/nav";
import { useApi } from "./use-api";
import { useParam } from "./use-params";

export interface ChannelState {
  channels: Channel[];
  channel: Channel | null;
  loading: boolean;
  error: Error | null;
}

/** The channel named in the URL, else the one picked last time, else the first. */
export function useChannel(): ChannelState {
  const { data, error, loading } = useApi<{ channels: Channel[] }>("/api/channels");
  const param = useParam("channel");
  const [remembered, setRemembered] = useState<string | null>(null);
  useEffect(() => {
    try {
      setRemembered(window.localStorage.getItem(CHANNEL_STORAGE_KEY));
    } catch {
      setRemembered(null);
    }
  }, []);
  const channels = data?.channels ?? [];
  const channel = useMemo(() => {
    const find = (k: string | null) => (k ? channels.find((c) => c.id === k || c.alias === k) : undefined);
    return find(param) ?? find(remembered) ?? channels[0] ?? null;
  }, [channels, param, remembered]);
  useEffect(() => {
    if (!channel || !param) return;
    try {
      window.localStorage.setItem(CHANNEL_STORAGE_KEY, channel.alias ?? channel.id);
    } catch {
      // Private windows may refuse storage; the URL still carries the channel.
    }
  }, [channel, param]);
  return { channels, channel, loading, error };
}
