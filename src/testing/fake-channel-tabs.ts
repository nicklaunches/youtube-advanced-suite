import { CHANNEL_INSIGHT_BROWSE_IDS, type ChannelInsightTab } from "../core/catalog/insights.ts";
import { trafficSourceInfo } from "../core/catalog/traffic.ts";
import { encodeChannelParams, encodeContinuation } from "../core/insights/channel-request.ts";
import { encodeInsightParams } from "../core/insights/request.ts";
import { addDays } from "../core/util/dates.ts";
import type { FakeStudio } from "./fake-studio.ts";
import { between, unit } from "./random.ts";

/**
 * Channel analytics tab answers in the shapes Studio uses (cards keyed by `accessibilityId`, chips keyed by their
 * `configKey`, the online-times grid as colour steps), filled with made-up creators, videos and numbers.
 */

const fakeOtherVideo = (n: number) => `FakeVid${String(8000 + n).padStart(4, "0")}`;
const fakeOtherChannel = (n: number) => `UCFakeChannel${String(80000000000 + n).padStart(11, "0")}`;

export const DEMO_CREATORS = [
  "Gearworks Lab",
  "Torque Notes",
  "The Cutaway Shed",
  "Bolt and Bearing",
  "Small Engine Hour",
  "Pressure Drop",
  "Flywheel Studio",
  "Spanner Theory",
];

const OTHER_TITLES = [
  "Every gear in a bicycle hub, explained",
  "A diesel engine in slow motion",
  "What happens inside a hydraulic press",
  "Why turbochargers whistle",
  "The clockwork inside a parking meter",
  "How a carburettor mixes air and fuel",
  "A two-stroke engine, cut in half",
  "The valve that saves every boiler",
  "How a differential lets wheels turn apart",
  "Inside a vending machine coin counter",
  "Rotary engines in four minutes",
  "How a starter motor grabs the flywheel",
];

const AGE_VALUES = ["AGE_13_17", "AGE_18_24", "AGE_25_34", "AGE_35_44", "AGE_45_54", "AGE_55_64", "AGE_65_PLUS"];
const DEVICE_VALUES = ["MOBILE", "DESKTOP", "TV", "TABLET"];
const GENDER_LABELS: Record<string, string> = { MALE: "Male", FEMALE: "Female", USER_SPECIFIED: "User-specified" };

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LEVEL_TEXT = [
  "",
  "Few of your viewers are on YouTube",
  "Some of your viewers are on YouTube",
  "Many of your viewers are on YouTube",
  "Most of your viewers are on YouTube",
];
const hourText = (h: number) => `${String(h % 12 === 0 ? 12 : h % 12).padStart(2, "0")}:00 ${h < 12 ? "AM" : "PM"}`;
const text = (content: string) => ({ content });
const pct = (x: number) => `${(Math.round(x * 1000) / 10).toFixed(1)}%`;
const compact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n));

function routeCommand(params: Record<string, string>) {
  return {
    commandContext: {
      onTap: {
        innertubeCommand: {
          studioWebNavigationCommand: {
            routeName: "channel.analytics.explore",
            routeParams: Object.entries(params).map(([key, value]) => ({ key, value })),
          },
        },
      },
    },
  };
}

const tapUrl = (url: string) => ({
  commandContext: { onTap: { innertubeCommand: { commandMetadata: { webCommandMetadata: { url } } } } },
});

const tapOwnVideo = (videoId: string) => ({
  commandContext: {
    onTap: {
      innertubeCommand: {
        browseEndpoint: {
          browseId: "FEanalytics_hub_video_overview",
          params: encodeInsightParams(videoId),
          canonicalBaseUrl: `/video/${videoId}/analytics/hub_overview`,
        },
      },
    },
  },
});

function card(key: string, headline: string, sublabel: string | null, body: unknown, route?: Record<string, string>) {
  return {
    cardViewModel: {
      topContent: {
        sectionHeaderViewModel: { headline: text(headline), ...(sublabel ? { sublabel: text(sublabel) } : {}) },
      },
      bodyContent: body,
      accessibilityId: key,
      ...(route ? { rendererContext: routeCommand(route) } : {}),
    },
  };
}

const rowsBody = (items: unknown[], chips?: unknown) => ({
  linearLayoutViewModel: { items: chips ? [chips, ...items] : items },
});

function chipBar(keys: readonly string[], labels: readonly string[], selected: number) {
  return {
    chipBarViewModel: {
      chips: keys.map((k, i) => ({
        chipViewModel: {
          text: labels[i],
          selected: i === selected,
          tapCommand: { innertubeCommand: { suspenseCommand: { configKey: k } } },
        },
      })),
    },
  };
}

function shareRow(title: string, share: number) {
  return {
    listItemViewModel: {
      title: text(title),
      trailingLabel: text(pct(share)),
      bottomAccessory: {
        horizontalBarViewModel: {
          segments: [
            { percentage: share, label: title },
            { percentage: 1 - share, label: "Other" },
          ],
        },
      },
    },
  };
}

/** Shares that add up to 1, largest first, or shaped by `weights` (one per row) when given. */
function shares(seed: string, n: number, part: string, weights?: readonly number[]): number[] {
  const raw = Array.from(
    { length: n },
    (_, i) => (weights?.[i] ?? 1 / (i + 1) ** 1.3) * between(0.75, 1.25, seed, part, i),
  );
  const sum = raw.reduce((a, b) => a + b, 0);
  const out = raw.map((x) => Math.round((x / sum) * 10000) / 10000);
  return weights ? out : out.sort((a, b) => b - a);
}

/** Viewer activity for one hour of one day in UTC: higher in the evening, a little higher at the weekend. */
function activityLevel(seed: string, day: number, hour: number): number {
  const fromPeak = Math.min(Math.abs(hour - 19), 24 - Math.abs(hour - 19));
  const evening = Math.exp(-(fromPeak ** 2) / 18);
  const afternoon = 0.5 * Math.exp(-((hour - 14) ** 2) / 10);
  const weekend = day === 0 || day === 6 ? 0.25 : 0;
  const v = evening + afternoon + weekend + between(-0.15, 0.15, seed, "online", day, hour);
  return v > 1 ? 4 : v > 0.6 ? 3 : v > 0.3 ? 2 : 1;
}

function heatmapCard(studio: FakeStudio, utcOffsetMinutes: number) {
  const shift = Math.round(utcOffsetMinutes / 60);
  const days = DAY_NAMES.map((name, d) => ({
    dayLabelMessage: name,
    cells: Array.from({ length: 24 }, (_, h) => {
      const utc = (((d * 24 + h - shift) % 168) + 168) % 168;
      const level = activityLevel(studio.seed, Math.floor(utc / 24), utc % 24);
      const label = `${name} ${hourText(h)}`;
      return {
        color: { ytSysColorBaselineReference: `YT_SYS_COLOR_BASELINE_REFERENCE_BLUE_${level * 2 - 1}` },
        tooltip: {
          hoverCardViewModel: {
            title: text(label),
            items: [{ listItemViewModel: { title: text(LEVEL_TEXT[level] as string) } }],
          },
        },
        accessibilityLabel: `${label}: ${LEVEL_TEXT[level]}`,
      };
    }),
  }));
  const sign = utcOffsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(utcOffsetMinutes);
  const zone = `GMT${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  return {
    cardViewModel: {
      topContent: {
        sectionHeaderViewModel: {
          headline: text("When your viewers are on YouTube"),
          sublabel: text(`‎⁨Your local time (${zone})⁩ • ⁨Last 28 days⁩`),
        },
      },
      bodyContent: {
        audienceOnlineHeatmapViewModel: {
          days,
          hourLabelMessages: ["12 AM", "6 AM", "12 PM", "6 PM", "11 PM"],
          accessibilityId: "audience_online_heatmap",
        },
      },
      accessibilityId: "audience_online",
    },
  };
}

function viewsChart(studio: FakeStudio, key: string, metric: string) {
  const points: { domain: number; measure: number }[] = [];
  for (let i = 27; i >= 0; i--) {
    const day = addDays(studio.endDay, -i);
    const views = studio.videos.reduce((s, v) => s + studio.views(v, day), 0);
    points.push({ domain: Date.parse(`${day}T00:00:00Z`), measure: views });
  }
  return card(
    `analytics_hub.FEanalytics_hub_channel_overview.${key}`,
    "Views",
    null,
    {
      linearLayoutViewModel: { items: [{ lineChartViewModel: { series: [{ label: "Views", dataPoints: points }] } }] },
    },
    { metric, explore_type: "TABLE_AND_CHART", time_period: "4_weeks", entity_type: "CHANNEL" },
  );
}

function topOwnVideos(studio: FakeStudio, n: number) {
  const days = Array.from({ length: 28 }, (_, i) => addDays(studio.endDay, -i));
  return studio.videos
    .map((v) => ({ v, views: days.reduce((s, d) => s + studio.views(v, d), 0) }))
    .sort((a, b) => b.views - a.views)
    .slice(0, n);
}

/** How the channel's views of the last 28 days split across a breakdown, largest first, as shares of all its views. */
function mixOf(studio: FakeStudio, dimension: string): [value: string, share: number][] {
  const totals = new Map<string, number>();
  let all = 0;
  for (let i = 0; i < 28; i++) {
    const day = addDays(studio.endDay, -i);
    for (const v of studio.videos) {
      const views = studio.views(v, day);
      if (!views) continue;
      all += views;
      for (const s of studio.breakdown(dimension, v)) totals.set(s.value, (totals.get(s.value) ?? 0) + views * s.share);
    }
  }
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([value, v]) => [value, Math.round((v / (all || 1)) * 10000) / 10000]);
}

/** The channel's traffic source types over the last 28 days, largest first, as labels and shares. */
function sourceMix(studio: FakeStudio, n: number): { names: string[]; shares: number[] } {
  const top = mixOf(studio, "TRAFFIC_SOURCE_TYPE").slice(0, n);
  return { names: top.map(([t]) => trafficSourceInfo(t).label), shares: top.map(([, s]) => s) };
}

/** A profile's shares of a breakdown in the order of `values`, or null without a profile. */
function profileMix(studio: FakeStudio, dimension: string, values: readonly string[]): number[] | null {
  if (!studio.profile) return null;
  const mix = new Map(mixOf(studio, dimension));
  return values.map((v) => mix.get(v) ?? 0);
}

function overview(studio: FakeStudio) {
  const top = topOwnVideos(studio, 5);
  const mix = studio.profile ? sourceMix(studio, 5) : null;
  const sources = mix?.names ?? ["Browse features", "Suggested videos", "YouTube search", "External", "Channel pages"];
  const s = mix?.shares ?? shares(studio.seed, sources.length, "ovsrc");
  return [
    viewsChart(studio, "key_metric_views", "EXTERNAL_VIEWS"),
    card(
      "analytics_hub.FEanalytics_hub_channel_overview.top_content",
      "Top content in this period",
      "Views • Last 28 days",
      rowsBody(
        top.map(({ v, views }) => ({
          listItemViewModel: {
            title: text(v.title),
            trailingLabel: text(compact(views)),
            rendererContext: tapOwnVideo(v.videoId),
          },
        })),
      ),
      { dimension: "VIDEO", metric: "EXTERNAL_VIEWS", time_period: "4_weeks", explore_type: "TABLE_AND_CHART" },
    ),
    card(
      "analytics_hub.FEanalytics_hub_channel_overview.how_viewers_find_videos",
      "How viewers find your videos",
      "Views • Last 28 days",
      rowsBody(sources.map((name, i) => shareRow(name, s[i] as number))),
      {
        dimension: "TRAFFIC_SOURCE_TYPE",
        metric: "EXTERNAL_VIEWS",
        time_period: "4_weeks",
        explore_type: "TABLE_AND_CHART",
      },
    ),
  ];
}

function content(studio: FakeStudio) {
  const stayed = between(0.55, 0.75, studio.seed, "stayed");
  const top = topOwnVideos(studio, 5);
  return [
    card("analytics_hub.FEanalytics_hub_channel_content.how_viewers_engaged", "How viewers engaged", "Last 28 days", {
      linearLayoutViewModel: {
        items: [
          { horizontalBarViewModel: { segments: [{ percentage: stayed }, { percentage: 1 - stayed }] } },
          { simpleMetricViewModel: { value: text(pct(stayed)), subtitle: text("Stayed to watch") } },
          { simpleMetricViewModel: { value: text(pct(1 - stayed)), subtitle: text("Swiped away") } },
        ],
      },
    }),
    card(
      "analytics_hub.FEanalytics_hub_channel_content.content_by_external_views",
      "Top content",
      "Views • Last 28 days",
      rowsBody(
        top.map(({ v, views }) => ({
          listItemViewModel: {
            title: text(v.title),
            trailingLabel: text(compact(views)),
            rendererContext: tapOwnVideo(v.videoId),
          },
        })),
      ),
      { dimension: "VIDEO", metric: "EXTERNAL_VIEWS", time_period: "4_weeks" },
    ),
  ];
}

function audience(studio: FakeStudio, utcOffsetMinutes: number) {
  const seed = studio.seed;
  const profile = studio.profile;
  const segs = shares(seed, 3, "segments", [0.7, 0.2, 0.1]);
  const countries = profile?.countryNames.slice(0, 5) ?? [
    "United States",
    "India",
    "United Kingdom",
    "Germany",
    "Canada",
  ];
  const theirs = profile?.creators.flatMap((c) => c.videos.map((v) => ({ ...v, creator: c.name }))) ?? [];
  const devices = ["Mobile phone", "Computer", "TV", "Tablet"];
  const ages = ["13-17 years", "18-24 years", "25-34 years", "35-44 years", "45-54 years", "55-64 years", "65+ years"];
  const subscribed =
    profileMix(studio, "SUBSCRIBED_TO_UPLOADER_STATE", ["SUBSCRIBED"])?.[0] ?? between(0.04, 0.2, seed, "subscribed");
  const interestVariants = ["audience_interests_default", "audience_interests_video", "audience_interests_shorts"];
  const interests = interestVariants.map((_key, vi) =>
    card(
      "analytics_hub.FEanalytics_hub_channel_audience.interests",
      "What your audience watches",
      "Last 7 days",
      rowsBody(
        Array.from({ length: 5 }, (_, i) => {
          if (theirs.length) {
            const v = theirs[(i * 7 + vi * 3) % theirs.length] as (typeof theirs)[number];
            return {
              listItemViewModel: {
                title: text(v.title),
                subtitle: text(`‎⁨${v.creator}⁩ • ⁨${compact(v.views)} views⁩ • ⁨${addDays(studio.endDay, -v.daysAgo)}⁩`),
                rendererContext: tapUrl(`https://www.youtube.com/watch?v=${v.videoId}`),
              },
            };
          }
          const n = 1 + ((i + vi * 3) % OTHER_TITLES.length);
          const creator = DEMO_CREATORS[(n * 3) % DEMO_CREATORS.length] as string;
          const views = Math.round(between(8_000, 2_500_000, seed, "interest", n));
          const published = addDays(studio.endDay, -Math.round(between(2, 40, seed, "ipub", n)));
          return {
            listItemViewModel: {
              title: text(OTHER_TITLES[n - 1] as string),
              subtitle: text(`‎⁨${creator}⁩ • ⁨${compact(views)} views⁩ • ⁨${published}⁩`),
              rendererContext: tapUrl(`https://www.youtube.com/watch?v=${fakeOtherVideo(n)}`),
            },
          };
        }),
        chipBar(interestVariants, ["All", "Videos", "Shorts"], vi),
      ),
    ),
  );
  const ageShares =
    profileMix(studio, "VIEWER_AGE", AGE_VALUES) ??
    shares(seed, ages.length, "age", [0.04, 0.17, 0.33, 0.24, 0.12, 0.07, 0.03]);
  const geo = profile
    ? mixOf(studio, "COUNTRY")
        .slice(0, 5)
        .map(([code, share]) => ({
          name: profile.countryNames[profile.countries.findIndex((c) => c.value === code)] ?? code,
          share,
        }))
    : shares(seed, countries.length, "geo").map((share, i) => ({ name: countries[i] as string, share }));
  return [
    card(
      "audience_segments",
      "Monthly audience",
      "Last 28 days",
      {
        linearLayoutViewModel: {
          items: [
            { horizontalBarViewModel: { segments: segs.map((p) => ({ percentage: p })) } },
            ...["New viewers", "Casual viewers", "Regular viewers"].map((t, i) => ({
              listItemViewModel: { title: text(t), trailingLabel: text(pct(segs[i] as number)) },
            })),
          ],
        },
      },
      { explore_type: "UNIQUE_VIEWERS_BY_SEGMENTS", time_period: "4_weeks" },
    ),
    heatmapCard(studio, utcOffsetMinutes),
    card(
      "analytics_hub.FEanalytics_hub_channel_audience.competition",
      "Channels your audience watches",
      "Last 28 days",
      rowsBody(
        (
          profile?.competitors.slice(0, 5) ??
          DEMO_CREATORS.slice(0, 5).map((name, i) => ({
            name,
            subscribers: between(4_000, 900_000, seed, "subs", i),
          }))
        ).map(({ name, subscribers }, i) => ({
          listItemViewModel: {
            title: text(name),
            subtitle: text(`${compact(subscribers)} subscribers`),
            rendererContext: tapUrl(`https://www.youtube.com/channel/${fakeOtherChannel(i + 1)}`),
          },
        })),
      ),
    ),
    ...interests,
    card(
      "analytics_hub.audience_top_geographies_all",
      "Top geographies",
      "Views • Last 28 days",
      rowsBody(
        geo.map((g) => shareRow(g.name, g.share)),
        chipBar(["top_countries_CONTENT_ANALYSIS_TYPE_ALL_CONTENT"], ["All"], 0),
      ),
      { dimension: "COUNTRY", metric: "EXTERNAL_VIEWS", time_period: "4_weeks", explore_type: "TABLE_AND_CHART" },
    ),
    card(
      "FEanalytics_hub_channel_audience.device_type",
      "Device type",
      "Watch time (hours) • Last 28 days",
      (() => {
        const d = profileMix(studio, "DEVICE_PLATFORM_TYPE", DEVICE_VALUES) ?? shares(seed, devices.length, "device");
        return {
          linearLayoutViewModel: {
            items: [
              chipBar([".device_type_CONTENT_ANALYSIS_TYPE_ALL_CONTENT"], ["All"], 0),
              { horizontalBarViewModel: { segments: d.map((p) => ({ percentage: p })) } },
              ...devices.map((t, i) => ({
                listItemViewModel: { title: text(t), trailingLabel: text(pct(d[i] as number)) },
              })),
            ],
          },
        };
      })(),
      { dimension: "DEVICE_PLATFORM_TYPE", metric: "EXTERNAL_WATCH_TIME", time_period: "4_weeks" },
    ),
    card(
      "analytics_hub.FEanalytics_hub_channel_audience.demographics_age",
      "Age",
      "Views • Last 28 days",
      rowsBody(
        ages.map((t, i) => shareRow(t, ageShares[i] as number)),
        chipBar(["age_CONTENT_ANALYSIS_TYPE_ALL_CONTENT"], ["All"], 0),
      ),
      { explore_type: "DEMOGRAPHICS", metric: "EXTERNAL_VIEWS", time_period: "4_weeks" },
    ),
    ...(profile
      ? [
          card(
            "analytics_hub.FEanalytics_hub_channel_audience.demographics_gender",
            "Gender",
            "Views • Last 28 days",
            rowsBody(
              mixOf(studio, "VIEWER_GENDER").map(([g, p]) => shareRow(GENDER_LABELS[g] ?? "Other", p)),
              chipBar(["gender_CONTENT_ANALYSIS_TYPE_ALL_CONTENT"], ["All"], 0),
            ),
            { explore_type: "DEMOGRAPHICS", metric: "EXTERNAL_VIEWS", time_period: "4_weeks" },
          ),
        ]
      : []),
    card(
      "analytics_hub.FEanalytics_hub_channel_audience.watch_time_from_subscribers",
      "Watch time from subscribers",
      "Watch time (hours) • Last 28 days",
      {
        linearLayoutViewModel: {
          items: [
            { horizontalBarViewModel: { segments: [{ percentage: subscribed }, { percentage: 1 - subscribed }] } },
            { simpleMetricViewModel: { value: text(pct(subscribed)), subtitle: text("Subscribed") } },
            { simpleMetricViewModel: { value: text(pct(1 - subscribed)), subtitle: text("Not subscribed") } },
          ],
        },
      },
      { dimension: "SUBSCRIBED_TO_UPLOADER_STATE", metric: "EXTERNAL_WATCH_TIME", time_period: "4_weeks" },
    ),
  ];
}

function page(cards: unknown[]) {
  return {
    contents: {
      singleColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [{ itemSectionRenderer: { contents: [{ adaptiveCardGridViewModel: { items: cards } }] } }],
                },
              },
            },
          },
        ],
      },
    },
  };
}

/** The answer to a channel tab's `browse` request. */
export function fakeChannelTab(studio: FakeStudio, tab: ChannelInsightTab, utcOffsetMinutes = 0): unknown {
  if (tab === "research") {
    const token = encodeContinuation(
      CHANNEL_INSIGHT_BROWSE_IDS.research,
      encodeChannelParams(studio.channelId, "research"),
    );
    return {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  richGridRenderer: {
                    contents: [
                      { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token } } } },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    };
  }
  if (tab === "overview") return page(overview(studio));
  if (tab === "content") return page(content(studio));
  return page(audience(studio, utcOffsetMinutes));
}

/** The research grid the research tab's page asks for: other creators' videos with an outlier factor. */
export function fakeResearchGrid(studio: FakeStudio): unknown {
  const theirs = studio.profile?.creators.flatMap((c) => c.videos.map((v) => ({ ...v, creator: c.name }))) ?? [];
  const items = Array.from({ length: theirs.length ? Math.min(24, theirs.length) : 24 }, (_, i) => {
    const n = 20 + i;
    const other = theirs[i];
    const videoId = other?.videoId ?? fakeOtherVideo(n);
    const title = other?.title ?? (OTHER_TITLES[i % OTHER_TITLES.length] as string);
    const factor = Math.max(2, Math.round(between(1.5, 30, studio.seed, "outlier", i) ** (1 - unit("r", i) * 0.3)));
    return {
      richItemRenderer: {
        content: {
          shortsLockupViewModel: {
            entityId: `shorts-shelf-item-${videoId}`,
            onTap: {
              innertubeCommand: {
                commandMetadata: { webCommandMetadata: { url: `https://www.youtube.com/watch?v=${videoId}` } },
              },
            },
            belowThumbnailLockupMetadata: {
              lockupMetadataViewModel: {
                title: text(title),
                metadata: {
                  contentMetadataViewModel: {
                    metadataRows: [
                      {
                        metadataParts: [
                          { text: text(other?.creator ?? (DEMO_CREATORS[i % DEMO_CREATORS.length] as string)) },
                        ],
                      },
                      { badges: [{ badgeViewModel: { badgeText: `${factor}x` } }] },
                    ],
                  },
                },
              },
            },
          },
        },
      },
    };
  });
  return {
    onResponseReceivedActions: [
      {
        reloadContinuationItemsCommand: {
          targetId: "content_research_grid",
          slot: "RELOAD_CONTINUATION_SLOT_BODY",
          continuationItems: items,
        },
      },
    ],
  };
}
