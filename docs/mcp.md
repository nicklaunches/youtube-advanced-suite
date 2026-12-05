# Connect your AI (MCP)

`plaudo-yt mcp` lets an AI assistant answer questions about your channel from the data plaudo-yt already captured, such as "which videos grew most in the last 28 days?" or "where does my search traffic come from?". It is a [Model Context Protocol](https://modelcontextprotocol.io) server: your AI client (Claude Code, Claude Desktop, Cursor, VS Code and others) starts it as a child process on your computer and talks to it over standard input and output.

It only reads. The tools read the local database and nothing else: they never start a capture, sign in, reach YouTube or Google, or write a file or a row. The server opens no network port and needs no token, and it does not need `plaudo-yt serve` to be running.

What the tools return goes to your AI client, and your client sends it to its model provider as part of your chat, the same as anything you paste in. Only connect a client you are happy to show your channel's numbers and comments to. See [Trust model](server-security.md#the-mcp-server) for the details.

## Connecting a client

The quickest way is the Settings menu of the dashboard: "Connect your AI (MCP)..." shows the snippets for this install with copy buttons. From a terminal, `plaudo-yt mcp --print-config [client]` prints the same snippet on standard output and where it goes on standard error. It uses the command this install can be started with: `plaudo-yt` when the one on your PATH is this install, `npx -y plaudo-yt` when it runs from npx, otherwise the absolute paths of Node and the CLI. A data folder other than the default (`--home` or `PLAUDO_HOME`) and a `--db` file are passed on as `--home` and `--db`, because a client starts the server without your shell's environment.

Clients: `generic` (the default), `claude-code`, `claude-desktop`, `cursor` and `vscode`.

**Claude Code**, once in a terminal:

```sh
claude mcp add --scope user plaudo-yt -- npx -y plaudo-yt mcp
```

With plaudo-yt installed globally, the command after `--` is `plaudo-yt mcp`. Leave out `--scope user` to add it to the current project only.

**Claude Desktop** (Settings, Developer, Edit Config, then restart), **Cursor** (`~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project) and most other clients take an `mcpServers` block:

```json
{
  "mcpServers": {
    "plaudo-yt": {
      "command": "npx",
      "args": ["-y", "plaudo-yt", "mcp"]
    }
  }
}
```

**VS Code** takes the same block with `"type": "stdio"` in `.mcp.json` at the workspace root (`plaudo-yt mcp --print-config vscode`).

To check it works, ask the assistant which channels it can see; it should call `yt_list_channels`.

To try it without a channel of your own, start `plaudo-yt serve --demo` once: the Connect your AI dialog of the demo dashboard gives a snippet with `--db` pointing at the made-up demo database in `<home>/demo/db.sqlite`, and the assistant then sees the two invented demo channels. The demo database is rebuilt each day, so its dates end today.

## Tools

Every answer is one JSON text. Every tool takes its arguments as a closed JSON Schema object (an unknown argument is an error that lists the known ones), is marked read-only, idempotent and closed-world in its annotations, and answers with:

- `freshness` (most tools): `capturedAt`, when the newest finished capture of the channel ended; `ageHours`; `lastRun` (id, status, preset, start and end); `dataThrough`, the newest day with daily numbers. Studio's daily numbers lag a day or two behind a capture.
- `units`: the unit of every metric in the answer. Watch time is in hours, other durations (average view duration) in seconds, rates (click-through rate, average percentage viewed) in percent (5.2 means 5.2%), counts as plain numbers. Days are `YYYY-MM-DD`, times ISO 8601 in UTC.

Periods work like the dashboard's: `days` (1 to 3660, default 28) is the last N days up to the newest captured day; `start` and `end` (`YYYY-MM-DD`, inclusive, both or neither, at most 3660 days) give a custom period instead. Changes compare with the previous period of the same length. `channel` is a channel id or alias and may be left out when only one channel is stored; `video` is an 11-character video id.

| Tool                        | Arguments                                                                                                                                                                                                      | Returns                                                                                                                                                                                      | Caps                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `yt_list_channels`          | none                                                                                                                                                                                                           | Every stored channel: id, alias, title, handle, number of videos, freshness.                                                                                                                 | 50 channels                                                              |
| `yt_channel_overview`       | `channel`, `days` or `start`/`end`, `top` (default 10), `topBy` (metric key, default `EXTERNAL_VIEWS`)                                                                                                         | Headline totals for the period with the previous period and the change, lifetime totals, the top videos in the period.                                                                       | `top` at most 25                                                         |
| `yt_daily_series`           | `channel` or `video`, `metrics` (default `["EXTERNAL_VIEWS"]`), `days` or `start`/`end`, `granularity` (`day`, `week`, `month`)                                                                                | Values per day, week (Monday first) or month, and the period's totals. Weeks and months sum days; rates are weighted, not added.                                                             | 1 to 6 metrics, at most 400 points                                       |
| `yt_list_videos`            | `channel`, `search` (title), `kind` (`video`, `short`, `live`, `unknown`), `sort` (`published`, `views`, `watch_time`, `impressions`, `ctr`, `title`), `days` or `start`/`end`, `limit` (default 20), `offset` | Videos with views, watch time, impressions and click-through rate: lifetime totals without a period, sums of the daily numbers with one.                                                     | `limit` at most 100                                                      |
| `yt_video_summary`          | `video` (required), `days` or `start`/`end`                                                                                                                                                                    | Details, lifetime totals, the period with its change, breakdowns (top 5 rows each), retention key points, comment counts.                                                                    | 12 breakdowns, 5 rows each                                               |
| `yt_retention_curve`        | `video` (required), `points` (default 50), `snapshot` (a capture day)                                                                                                                                          | Viewers still watching (percent) by position in seconds and as a share of the length, downsampled evenly, with key points at 25, 50, 75 and 100%.                                            | `points` 2 to 200                                                        |
| `yt_traffic_sources`        | `channel` or `video`, `period` (a stored label such as `28d`)                                                                                                                                                  | Views, watch time, impressions and click-through rate per traffic source, each source's share of views, and which ones have detail rows.                                                     | 40 sources                                                               |
| `yt_traffic_source_details` | `channel` or `video`, `source` (required, such as `YT_SEARCH`), `period`, `limit` (default 25)                                                                                                                 | The rows behind one source: search terms, suggesting videos, external sites, playlists and so on. A channel without its own tables gets the sums of its videos' tables, marked `lowerBound`. | `limit` at most 100                                                      |
| `yt_audience`               | `channel`, `section` (`all`, `breakdowns`, `lists`, `online_times`), `dimension`, `card`, `limit` (default 10)                                                                                                 | The Audience view: breakdowns (geography, age, gender, device, subscription status and the rest captured), Studio's audience list cards, and the hours viewers are on YouTube.               | 12 breakdowns, 30 cards, `limit` at most 50 rows each                    |
| `yt_comments`               | `channel`, `video`, `search`, `unanswered`, `questions`, `days` (0 for all) or `start`/`end`, `limit` (default 20), `offset`, `includeReplies` (default true), `omitAuthorNames` (default false)               | Viewers' comments, newest first, with the channel's replies, counts of answered and unanswered threads. Names are shown unless `omitAuthorNames` is set.                                     | `limit` at most 50 threads, 10 replies each, 1000 characters per comment |
| `yt_capture_status`         | `channel`, `limit` (default 10)                                                                                                                                                                                | Freshness per channel, when comments were last read, and the latest capture runs with status, preset, requests, failed and cut-off tasks.                                                    | `limit` at most 50 runs                                                  |
| `yt_describe_metrics`       | none                                                                                                                                                                                                           | Metric keys with Studio's label, the unit answers use and whether period sums add them up; breakdown dimensions; traffic source types; the period conventions.                               |                                                                          |

An unknown channel or video is a tool error that names the tool listing the valid ones (`yt_list_channels`, `yt_list_videos`). So is a period without data, a metric the database does not hold, or a table that was never captured, each with what to do next. A tool error comes back as a normal answer marked `isError`, so the assistant can read it and try again.

## Limits

- The numbers are as new as the last capture. The server cannot start one; run `plaudo-yt capture` or use the dashboard's capture button.
- Comments are read-only, as everywhere in plaudo-yt: no tool can reply, like, heart or moderate.
- The database is opened read-only on the first tool call. When there is none yet, or its layout is older than this version reads (`plaudo-yt db migrate` fixes that) or newer, every tool says so instead of answering.
- One request is answered at a time; large answers are capped as in the table above.

## Protocol

Standard input and output carry newline-delimited JSON-RPC 2.0 messages and nothing else; diagnostics go to standard error (`--verbose` adds more). The server exits when its input closes. It speaks protocol version 2026-07-28 (stateless requests that name the version in `_meta`, and `server/discover`) and the earlier versions 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05 through `initialize`. It offers the tools capability only. The JSON-RPC handling is written in this repository (`src/mcp/`), with no extra dependency.

## Privacy

- The server reads only the database file. It never reads a saved session (`profiles/*/session.json`), the install token or a Chrome profile, and no tool returns a file path. `test/mcp/read-only.test.ts` fails if the MCP code loads the capture or sign-in services, the browser, session or network modules, and `test/session/guard.test.ts` runs every tool against a data folder with a made-up session file and fails if any cookie value appears in an answer.
- Commenters' names are in `yt_comments` answers by default, because they are in your Studio too. Pass `omitAuthorNames` (or ask the assistant to) to leave them out.
- Nothing is sent anywhere by plaudo-yt. What your AI client does with the answers is governed by that client and its model provider.
