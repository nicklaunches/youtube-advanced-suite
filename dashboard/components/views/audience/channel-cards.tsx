"use client";

import { useMemo } from "react";
import { ListCard } from "@/components/data/list-card";
import { SectionCard } from "@/components/layout/section-card";
import { NotCaptured } from "@/components/states/not-captured";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useParam, useSetParams } from "@/hooks/use-params";
import type { Check, InsightList } from "@/lib/api";
import type { CaptureTarget } from "@/lib/capture-run";
import { formatDay } from "@/lib/format";
import { cardTitle, groupKey, tabName, variantLabel, variantRank } from "./card-labels";

/** Studio tab request ("audience", "research:videos", ...) to its cards, each a group of variant lists. */
function groupLists(lists: InsightList[]): Map<string, Map<string, InsightList[]>> {
  const out = new Map<string, Map<string, InsightList[]>>();
  for (const l of lists) {
    const tabKey = l.tabVariant === "default" ? l.tab : `${l.tab}:${l.tabVariant}`;
    let cards = out.get(tabKey);
    if (!cards) {
      cards = new Map();
      out.set(tabKey, cards);
    }
    const k = groupKey(l);
    cards.set(k, [...(cards.get(k) ?? []), l]);
  }
  for (const cards of out.values())
    for (const [k, group] of cards)
      cards.set(
        k,
        [...group].sort((a, b) => variantRank(a) - variantRank(b)),
      );
  return out;
}

function CardGrid({ tab, cards, filePrefix }: { tab: string; cards: Map<string, InsightList[]>; filePrefix: string }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-sm text-muted-foreground">
        Lists from Studio&apos;s {tabName(tab)} tab, capture of {formatDay([...cards.values()][0]?.[0]?.snapshotDate)}.
        Names of other creators and their videos stay in your local database.
      </p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))] gap-4">
        {[...cards.entries()].map(([k, lists]) => (
          <ListCard
            key={`${tab}-${k}`}
            title={cardTitle(lists[0] as InsightList)}
            lists={lists}
            variantLabel={variantLabel}
            segments={k === "audience_segments"}
            urlKey={k.replace(/[^\w-]+/g, "-")}
            filename={(l) =>
              `${filePrefix}-${l.tab}-${k}${lists.length > 1 ? `-${variantLabel(l)}` : ""}`.toLowerCase()
            }
          />
        ))}
      </div>
    </div>
  );
}

/** Studio's list cards, one tab request at a time; the tab is kept in `?tab=` (the first tab drops it). */
export function ChannelCards({
  lists,
  filePrefix,
  captureTarget,
  check,
}: {
  lists: InsightList[];
  filePrefix: string;
  captureTarget: CaptureTarget;
  check?: Check | null;
}) {
  const set = useSetParams();
  const tabParam = useParam("tab");
  const groups = useMemo(() => groupLists(lists), [lists]);
  const tabKeys = [...groups.keys()];
  const tab = tabParam && groups.has(tabParam) ? tabParam : (tabKeys[0] ?? null);

  return (
    <SectionCard title="Channel cards">
      {!tab ? (
        <NotCaptured
          what="No channel cards stored for this channel."
          capture={captureTarget}
          check={check}
          section="channel_cards"
        />
      ) : tabKeys.length > 1 ? (
        <Tabs value={tab} onValueChange={(v) => set({ tab: v === tabKeys[0] ? null : v })} className="gap-4">
          <TabsList
            aria-label="Studio tab"
            className="h-auto max-w-full flex-wrap justify-start group-data-[orientation=horizontal]/tabs:h-auto"
          >
            {tabKeys.map((k) => (
              <TabsTrigger key={k} value={k} className="flex-none">
                {tabName(k)}
              </TabsTrigger>
            ))}
          </TabsList>
          {tabKeys.map((k) => (
            <TabsContent key={k} value={k}>
              <CardGrid tab={k} cards={groups.get(k) as Map<string, InsightList[]>} filePrefix={filePrefix} />
            </TabsContent>
          ))}
        </Tabs>
      ) : (
        <CardGrid tab={tab} cards={groups.get(tab) as Map<string, InsightList[]>} filePrefix={filePrefix} />
      )}
    </SectionCard>
  );
}
