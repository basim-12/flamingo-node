# Capabilities

What code from a drive may do on this machine, and who decides. This page covers every kind
of code datashell runs: what each one gets today, what we have decided, and what is still open.

## The rule

One rule for every kind of code: **javascript from a drive only computes.** It gets the
builtins and `sandbox`, and nothing else that reaches this machine. Reading files, starting
programs and using the network all happen inside a sandbox, a microVM
([sandbox](lib/node_modules/sandbox/README.md)), or in a module that drives one. What a sandbox
may do is its **caps**, and a bot's caps are granted to that bot, with `cli bot <name> --cap`.
A generator gets no `sandbox`; datashell may give it its own drive or the folder it is in, and
nothing else.

- **builtins**: `bare-path`, `bare-url` and `bare-crypto`. They only compute: they read no
  files, start no programs and open no connections, so every drive's code gets them.
- **`sandbox`**: the module that starts a microVM and sends it commands.
- **cap**: one thing a sandbox may do, like reach one host on the network.
- **grant**: saying yes to a cap, for one bot.

Today the word cap means two things: a module a generator may `require`, granted with
`cli cap +<name>` ([cap](lib/node_modules/cap/README.md)), and what a sandbox may reach on the
network ([sandbox](lib/node_modules/sandbox/README.md#caps-the-network)). Under the rule, only the
second stays.

## Every kind of code

| code | what it is | gets today | under the rule |
| --- | --- | --- | --- |
| a bot's `index.js` | what `cli bot <name> --run` runs, in the daemon's process | the builtins and `sandbox`; a `cli cap` grant changes nothing | the same. Decided |
| a bot's sandbox at `--run` | the microVM `index.js` sends commands to | `{}`: no network | the caps granted to the bot. A first `--run` without them fails |
| a bot's build | `setup.js`, which `cli bot <name> --build` runs inside a microVM, with Node | `{}`: no network | the build caps granted to the bot, apart from its run caps |
| a generator in a drive | what `cli pkg +<name> <drive>/generate` and `cli bot +<name> <drive>/generate` run | the builtins, plus each module its `package.json` lists that `cli cap` granted | the builtins, plus its own drive or folder. Decided, done later (question 4) |
| a generator from a local file | the same, run from a file on this machine | the builtins, plus every module `cli cap` granted | the same as a generator in a drive |
| a lib pack | a drive of plain javascript that other code requires | nothing yet: drive code can't require another drive | the builtins. Worked out after bot caps |
| a cap pack | a module that drives a sandbox, the "driver" ([box packs](lib/node_modules/sandbox/README.md#box-packs)). Today only `sandbox` | built in | lists the caps its sandbox needs |
| a gen pack | what a box pack's "builder" offers the build inside the microVM, like `sh` | built in: our image, where `setup.js` runs with Node | question 3 |
| an app | like a bot, but one app can run on several devices at once | not there yet | worked out after bot caps |

A module that loads a native addon, or `bare-subprocess`, is not a cap. Once javascript outside
a sandbox can start any program, there is nothing left for a cap to limit. So it gets a warning
and an explicit yes from the user, never a grant.

## The command

```text
cli bot <name> --cap         # what the bot asks for, and what is granted
cli bot <name> --cap +       # grant everything it asks for
cli bot <name> --cap -       # take back every grant
cli bot <name> --cap <cap>   # whether one cap is asked for and granted
cli bot <name> --cap +<cap>  # grant one cap
cli bot <name> --cap -<cap>  # take one back
```

## How code asks for caps

Not built yet. Today the sandbox takes `{ net, ports }` from its caller, and every bot gets
`{}`. What is planned:

- a drive lists the caps it needs in its `package.json`, separately for `setup.js` and
  `index.js`.
- a drive can also list caps that may never be asked for.
- a module lists either `dependencies` or `caps`, never both, so only a leaf module, the one
  that drives a sandbox, asks for caps.
- before a bot runs, the caps of every drive it depends on are collected and asked for once.

## Open questions

1. **What a cap looks like.** The sandbox knows two kinds today: a network rule like
   `allow@example.com:tcp:443`, and a port the host reaches inside, like `8080:8080`. We would
   write a cap as one of those, for example `cli bot <name> --cap +net:example.com:443`. Is
   that right, and which other kinds do we need (folder, memory, cpu)?
2. **What `--cap +` grants.** We would grant exactly what the bot asks for at that moment, so a
   later version that asks for more needs a new yes. Is that right?
3. **The build.** A bot's build caps are what `setup.js` may reach while it runs. If a box pack
   later builds with its own `build.js` instead, do the same build caps apply to it?
4. **Generators until they change.** Under the rule, a generator can no longer use `bare-fs`
   or `bare-process`, so it cannot copy files from this machine into a drive. Until
   generators are redone, do we keep `cli cap` for generators only, or does datashell give a
   generator its folder now? And how does a generator reach its drive or folder: through its
   own `sdb.disk`, or something else?
5. **Where a bot's grants are kept.** Today `cli cap` keeps one list for everything,
   `~/.ds/grants.json`. We would keep each bot's grants with the bot, so `cli bot -<name>`
   removes them too. Is that right?
