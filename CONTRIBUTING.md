# Contributing

Thanks for helping. This page covers setup, tests, the fixture rule and what kind of change fits the project.

## Setup

You need Node.js 24.13 or newer. Google Chrome is only needed to run a real capture; the tests never start a browser.

```sh
npm ci
npm run lint          # Biome (format and lint), the TypeScript check and the dashboard's TypeScript check
npm test              # every test, no network, no browser
npm run build         # dist/
```

The dashboard is a separate Next.js app in `dashboard/`, built with shadcn/ui and Tailwind CSS v4 and dressed in its own theme, Vellum (`dashboard/styles/vellum/`, `dashboard/components/vellum/` and the patched `dashboard/components/ui/`):

```sh
npm --prefix dashboard ci
npm run typecheck:dashboard   # the dashboard's TypeScript check alone (also part of npm run lint)
npm run build:dashboard       # dashboard/out
npm run build                 # copies it to dist/dashboard
npm run seed:demo             # data/demo.sqlite, fake data only
node dist/cli/index.js serve --db data/demo.sqlite
node src/cli/index.ts serve --demo --home <temp folder> --port 0   # two invented channels, built in <temp folder>/demo/
npm run screenshots           # docs/screenshots, from the demo server in headless Chrome
npm run build:registry        # dashboard/registry.json and dashboard/registry/, the Vellum shadcn registry
```

After both builds, `npm link` puts your build on the PATH as `plaudo-yt`.

Read [dashboard/DESIGN.md](dashboard/DESIGN.md) before changing the dashboard, and [dashboard/styles/vellum/README.md](dashboard/styles/vellum/README.md) before changing the theme. A change to a token, a `components/ui` file or a `components/vellum` file needs `npm run build:registry`: `npm test` fails while the registry is out of date, and the theme contrast test fails when a colour pair drops below its minimum. `npm run screenshots -- --out <folder>` writes the pictures somewhere else, for a look without touching `docs/screenshots`. Add shadcn components with `npx shadcn@latest add <component>` inside `dashboard/`; they land in `components/ui/`, which Biome leaves unformatted. The server's Content-Security-Policy refuses `style=` attributes in the exported HTML and `<style>` elements added at runtime, so check a new component against the rules in DESIGN.md. Run `npm test` again after `npm run build:dashboard`: one test reads the exported pages and skips itself when they are not built. `npm run screenshots` needs Google Chrome and the dashboard build; it starts `serve --demo` on a free port with a temporary home, so the pictures show only the invented Hollowshaft Lab channel and never your own data, and it takes a few minutes. The shots are 1440 by 900 retina laptop viewports (taller for a few views, plus a dark one and a 390 by 844 phone one); it fails on any console error, CSP violation or failed API call, so run it after a visible change and commit the new pictures with it.

`serve --demo` is the richer demo users see: its content is in `src/demo/` (invented names only, no real channel, creator, brand or person) and its generator in `src/demo/build.ts`; bump `DEMO_FORMAT` there when a change to the content or the fakes should rebuild existing demo databases. Use a temporary `--home` while developing, so the demo never lands in your real data folder. `npm run format` applies Biome's formatting. Sources run directly on Node (type stripping), so `node src/cli/index.ts <command>` works without a build. The code map, the interfaces and the dependency rules are in [docs/architecture.md](docs/architecture.md).

## Tests

Tests use `node:test` and live under `test/`, one folder per module. They run on scrubbed recordings in `test/fixtures/` and on `FakeStudio` (`src/testing/fake-studio.ts`), which answers join and insight requests with generated data and Studio's own error behaviour. Add a test with every change in behaviour; a parser fix comes with the fixture that shows the problem.

### Live check of auto-capture

`npm run test:live` is the one test that contacts Studio, so it is not part of `npm test` or CI. It starts a real `plaudo-yt serve` on a temporary database, waits for the scheduler to start a capture by itself, and checks that the run finished over plain HTTP, never started Chrome and stayed within the video limit (`serve --max-videos`, 3 by default). Copy `.env.live.example` to `.env.live`, set the channel id, sign that channel in once with `plaudo-yt login`, and stop any running `plaudo-yt serve` first. It takes up to about 10 minutes, and skips with the reason when the file or the sign-in is missing.

## Fixtures: never commit unscrubbed Studio responses

A Studio response holds your channel id, video ids, titles, search terms, numbers and session data. None of that may reach the repository, an issue or a pull request.

- Keep recordings outside the repository.
- Turn them into fixtures only with `node scripts/scrub-fixture.ts --out test/fixtures <input>=<output.json> ...` (`npm run scrub`). It replaces ids, titles, search terms, sites, hashtags, place names, URLs and free text with placeholders, drops tracking and context blocks, and alters every number and day.
- Read the scrubbed file before you commit it. `test/fixtures-are-clean.test.ts` fails on anything that looks like a real video, channel or playlist id, an image host, a watch link, an email address, a tracking key or a local path; it is a safety net, not a reason to skip reading.
- Never paste a raw response, a cookie, a header, a token or a session file into an issue or a pull request.

## When Studio changes

1. Run `plaudo-yt doctor --live` and a small capture with `--verbose` to find the failing step and the parse error's field path.
2. Record the new answer, scrub it, and add it as a fixture next to the old one.
3. Fix the parser, raise its number in `PARSER_VERSIONS`, and let `plaudo-yt reparse --stale` rebuild stored rows.

New metrics and dimensions go into the catalog through `docs/m0-enum-catalog.json` and `docs/m0-compat.json`, then `npm run gen:catalog`.

## Scope

The tool reads the signed-in user's own channel on the user's own machine. Contributions that add a hosted service, telemetry, data about other people's channels, or modelled numbers presented as Studio's are declined.

The saved session is allowed, inside these limits: `login` writes the user's Google cookies to `<home>/profiles/<name>/session.json`, owner-only (mode 0600 in a 0700 folder) and atomically, and only `src/core/session/` reads or writes it. Still forbidden, and declined in review:

- typing a password, filling a sign-in form or automating the sign-in in any way, or storing a password;
- sending a cookie or the computed `authorization` header anywhere but `studio.youtube.com` and `accounts.google.com` over https, or following a redirect with them;
- writing a cookie value or a header value to a log line, an error message, `--json` output, the database, an export, a fixture, an issue or a pull request (`test/session/guard.test.ts` fails when one appears);
- committing a session file, or any file copied from a data folder. Writes to YouTube (autoposting) are a later phase with their own design; please open an issue first.

## Pull requests

- One change per pull request, with tests, and `npm run lint` and `npm test` passing.
- Write plain English in code, docs and messages. Comment code only where the code cannot say it.
- Markdown: one line per paragraph, no hard wrapping.
- Update `CHANGELOG.md` under the unreleased version.
