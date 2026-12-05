# Before you use plaudo-yt

plaudo-yt is an unofficial tool. It is not made, endorsed or supported by YouTube or Google. YouTube is a trademark of Google LLC.

## What the tool does on your behalf

You sign in to YouTube Studio yourself, in a separate Chrome window with the tool's own profile; the tool never types your password or automates the sign-in. If your Google account manages several channels, it reads their names and handles (not your account's name or email) so you can pick one. It then saves the Google session to a file in its data folder that only your user account can read. Anyone who can read that file, or a backup of the folder, can act as your Google account until the session ends. `plaudo-yt logout` deletes the file; signing out of your Google account ends the session everywhere.

Captures use that session over plain HTTP, without a browser window, to ask Studio for the same analytics and published comments its own pages show, and the tool refreshes the session's cookies the way a browser does. It only reads: it changes nothing on your channel. What it reads stays in a database on your computer, the session is sent only to YouTube Studio and Google's sign-in service, and nothing is sent to the project. An AI client you connect to `plaudo-yt mcp` sends what it reads there, which can include comments and their authors' names, to its model provider.

## Automatic captures

While `plaudo-yt serve` runs, it also captures on its own, on by default: a Quick capture of each signed-in channel every 6 hours, with the same limits as a capture you start. These wait until you have accepted this notice, pause for a channel that needs a new sign-in, and back off after repeated failures. To turn them off, pick Off under Auto-capture in the dashboard's Settings menu, or start the server with `plaudo-yt serve --no-auto-capture`.

## What you should know

YouTube's Terms of Service restrict access to the service by automated means, which may cover reading your own analytics with your own session. The project cannot tell you whether your use is acceptable: read the Terms of Service and decide for your own channel. You, not the project, carry any consequence for your account.

The tool paces its requests, caps each run, and stops when Studio answers as signed out or keeps refusing; leave those limits in place. It depends on how Studio works today and may capture less, or nothing, after Studio changes.

## No warranty

The software is provided under the MIT licence (see LICENSE), as is, without warranty of any kind.

By typing yes when `plaudo-yt init` asks, by running it with `--yes`, or by clicking Accept in the dashboard, you confirm that you have read this notice and accept it.
