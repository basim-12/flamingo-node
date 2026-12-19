# datashell design

How the `cli` command is put together. How to use it is in [README.md](README.md).

## The command line

| File | Runs under | What it does |
| --- | --- | --- |
| [bin.js](bin.js) | Node | What the `cli` command points at (`package.json#bin`). Starts Bare with `bare-runtime`, the runtime npm installed, so `bare` does not have to be on `PATH`, and hands it the command line |
| [cli.js](cli.js) | Bare | Matches the command line against the commands `datashell.help()` returns, each one an api function, makes relative paths absolute against the folder the command was typed in, calls that function through `datashell()`, and turns what it returns into the printed lines. Ctrl+C while it watches a bot stops watching and leaves the bot running |

## The package

This folder is its own npm package, `datashell` ([package.json](package.json)). A dependent
installs it with `npm install ./scripts --save`. `require('datashell')` gives one function,
[lib/datashell.js](lib/datashell.js):

```js
const datashell = require('datashell')
const api = await datashell() // or datashell(root) for another storage folder
```

It returns the api in [the daemon](#the-daemon), over its socket, and starts the daemon if it
is not up. `root` is the storage folder, `~/.ds` unless given. `datashell.help()` returns every
command as json, `{ cli, api }`, like `{ "cli": "pkg -<name>", "api": "pkg.del" }`, and is what
`cli.js` reads the command line with. Besides the daemon's api, `datashell()` gives
`bot.attach(name, show)`, which `cli bot <name> --run --attach` calls: `show` gets what
`bot.see(name)` returns, then each line the bot logs, and the call settles with the bot's fields
once the bot stops ([bot/DESIGN.md](lib/node_modules/bot/DESIGN.md#attached-commands)).

flamingo starts its container with the older Docker module,
`require('datashell/lib/node_modules/sandbox/docker')`
([sandbox/README.md](lib/node_modules/sandbox/README.md#the-prepared-image)), because it runs
under Node and `lib/datashell.js` only under Bare.

## The modules

The parts of datashell are modules in [lib/node_modules](lib/node_modules), so they are
required by name, like `require('pkg')`, from `lib` and from each other.

| Module | What it does |
| --- | --- |
| [pkg](lib/node_modules/pkg/README.md) | named drives, the `cli pkg` commands |
| [bot](lib/node_modules/bot/README.md) | bots, the `cli bot` commands. For now it gives the api of `job` |
| [job](lib/node_modules/job/README.md) | runs the code in a drive: a bot's `index.js`, and generators for `pkg` |
| [load](lib/node_modules/load/README.md) | loads a `.js` file from a drive for `job`, and checks every `require` in it |
| [cap](lib/node_modules/cap/README.md) | which modules code from a drive may `require`, the `cli cap` commands |
| [sandbox](lib/node_modules/sandbox/README.md) | the microVM a bot's code runs commands in, and the older Docker module flamingo uses |
| [ref](lib/node_modules/ref/README.md) | `datlink.js`, which reads and writes `dat://` references |
| [json](lib/node_modules/json/README.md) | reads and writes datashell's json files |
| [mirror](lib/node_modules/mirror/README.md) | copies a folder into a drive and back |

## The daemon

One daemon per storage folder owns the drive storage and runs the bots. Every command talks to
it over a unix socket, `ds.sock`, instead of opening the storage itself. So two commands can
run at the same time, a package can be made while a bot runs, and a running bot's log can be
read.

| File | What it does |
| --- | --- |
| [lib/runtime.js](lib/runtime.js) | The api over [pkg](lib/node_modules/pkg/README.md), [bot](lib/node_modules/bot/README.md) and [cap](lib/node_modules/cap/README.md), in one process. The daemon runs this |
| [lib/daemon.js](lib/daemon.js) | Owns the storage, runs the bots, and serves the api on `ds.sock` |
| [lib/datashell.js](lib/datashell.js) | The same api, over the socket. `cli` and flamingo's `fw` use this. It starts the daemon if it is not up |
| [lib/socket.js](lib/socket.js) | How a command and the daemon talk: one JSON message per line |

A bot runs inside the daemon's own process, and a command can attach to it while it runs. How
is in [bot/DESIGN.md](lib/node_modules/bot/DESIGN.md#where-a-bot-runs).

The first command that needs the daemon starts it. While it is up, `ds.pid` holds its pid. It
exits once no command is connected and no bot is running, and because the bots run inside it,
it stays up for as long as one of them runs. A daemon that crashed leaves `ds.sock` behind; the
next one checks whether anything still answers there before it takes over.

## What runs where

The javascript from a drive never runs inside the microVM. A bot's `index.js` and a generator
run in the daemon's own process, on Bare, not in a process of their own. They can only
`require` what we hand them: the builtins, the granted modules for a generator, and the
[sandbox api](lib/node_modules/sandbox/README.md#the-api-requiresandbox) for `index.js`
([CODE.md](CODE.md)). So `index.js` has no power of its own, and does everything
inside the microVM by sending it commands.

The microVM is what holds everything else. Native software, like a bitcoin node, runs in there,
and it is the microVM that keeps it away from this machine, not anything in javascript. Inside
it, code runs as root, which is fine because the microVM contains it.

A few rules follow from that:

- A microVM's permissions are fixed while it runs. `index.js` cannot give it a network or mount
  another drive. To change them, the bot is stopped and started again.
- A bot runs the exact revision of `index.js` that its `bot.json` names, loaded once when it
  starts ([bot](lib/node_modules/bot/README.md#what-a-bot-is)).
- Every start and end of a microVM, and every api call in between, is a message on the bot's
  audit core ([sandbox](lib/node_modules/sandbox/README.md#identity)).
- `setup.js` is optional. Without one, `--build` prints `Nothing to build`.
- `cli bot <name>` shows the output drive's address from the start, before the first build.

## `setup.js` and `index.js`

A bot can have two files of code, and they do different jobs. `setup.js` is to the bot's
sandbox what a generator is to a drive: it fills it once, before anything uses it. `index.js` is
what runs, every time the bot starts.

`cli bot <name> --build` runs `setup.js` once, with Node, as root, in a microVM. What it writes
into `/out` is saved into the bot's output drive, and the build is never repeated: a second
`--build` prints `Already built`. So slow work, like compiling, happens once.

`cli bot <name> --run` starts `index.js`. Its sandbox has the output drive at `/out`, read
only. `index.js` can run commands in there too, but whatever they write outside `/out` is gone
when the bot stops, and `/out` itself it can only read. So what `setup.js` builds is kept and
shared by every run, and `index.js` cannot change it.

## Storage

```text
~/.ds/
├── pkgs.json       # { "<package-name>": "dat://...", ... }, see pkg
├── bots.json       # { "<bot-name>": "dat://...", ... }, see job
├── caps.json       # { "<bot-name>": ["<kind>:<value>", ...], ... }, see job
├── grants.json     # { "<module-name>": true, ... }, see cap
├── corestore/      # every drive and hypercore, in the namespaces below
├── ds.sock         # where the daemon listens
├── ds.pid          # the daemon's pid, while it is up
└── run/            # <bot-name>.pid while that bot runs
```

`pkgs.json`, `bots.json`, `caps.json` and `grants.json` are each written to a temporary file and then
renamed into place ([json.js](lib/node_modules/json/json.js)), so a crash never leaves half a file behind.

| Namespace in `corestore/` | What is in it |
| --- | --- |
| `pkg/<name>/<random id>` | the drive of a package made with `cli pkg +<name>` |
| `bot/<name>/<random id>` | the drive of a bot whose drive was made by `cli bot +<name>` |
| `build/<name>` | a bot's output drive, which `--build` writes into |
| `log/<name>` | a bot's log |
| `audit/<name>` | a bot's audit core, see [sandbox](lib/node_modules/sandbox/README.md#identity) |
