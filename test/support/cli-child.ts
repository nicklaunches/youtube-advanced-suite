/**
 * Runs `plaudo-yt <arguments>` in a process of its own against the fake Studio (over the plain HTTP mode, with the
 * session a test wrote), for tests that need a capture in another process: signals, and a run another process owns.
 * Never reaches the network: every request goes to the fake.
 */
import { runCli } from "../../src/cli/main.ts";
import { FakeStudio } from "../../src/testing/fake-studio.ts";
import { googleFetch } from "../session/support.ts";

const studio = new FakeStudio({ videoCount: 3, days: 10 });
process.exitCode = await runCli(process.argv.slice(2), { fetch: googleFetch(studio) });
