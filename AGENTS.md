# AGENTS.md

Notes for coding agents working on namedrop. User-facing docs are in [README.md](README.md).

namedrop is a local web page for editing Namecheap DNS records, served by a small proxy that holds the API key. The page is React, Tailwind and shadcn/ui, the same as [quench](https://github.com/adraffy/quench).

## Commands

```sh
bun install
bun run try                    # this checkout on a fake account
bun test
bun run check                  # Biome, then TypeScript (bun run fix applies Biome's fixes)
```

Run `bun run check` and `bun test` before calling work done, and look at UI changes in a real browser at desktop and phone widths. When running without `--demo`, set `NAMEDROP_CONFIG_DIR` to a temp folder and pass `--no-open --port <n>`. That folder also gets its own keychain entries, so the real key is never touched; `namedrop logout` with the same variable removes them.

Never test a write against a real domain. `src/mock.mjs` is what `--demo` and the tests talk to.

## Layout

```
src/
  cli.mjs           arg parsing, commands (login, logout, upgrade, version), opening the browser
  config.mjs        the settings file (~/.config/namedrop/.env) and the keychain (Bun.secrets)
  login.mjs         asking for the username and key in the terminal, and checking them
  server.mjs        static files, /config, and /api: the token, the proxy and its allow-list
  namecheap.mjs     the connection to Namecheap, and this machine's public IP
  upgrade.mjs       reinstall at the latest commit; the version and commit
  bundle.mjs        builds the page's JavaScript and CSS from ui/
  log.mjs           the line printed for each call to Namecheap
  mock.mjs          in-memory Namecheap for --demo and tests
ui/
  App.tsx           which screen to show, the address bar, keyboard shortcuts
  lib/dns.ts        zone logic with no DOM: validate, diff, rebase, encode
  lib/store.ts      the page's state, and everything that changes it: load, edit, save, undo
  lib/namecheap.ts  calls through the proxy, and reading Namecheap's XML
  components/       the page's own components
  components/ui/    shadcn's components
test/
```

## Conventions

- There's no build step to run: `bundle.mjs` builds the page once, when namedrop starts. Restart to see a change to `ui/`.
- A global install lives inside `node_modules`, where Bun skips `tsconfig.json` and Tailwind's Bun plugin skips source files. `bundle.mjs` works around both, so test changes to it with `bun pm pack` and a global install into a temp `BUN_INSTALL`.
- Anything the page needs at runtime is a dependency, not a dev dependency, because users build it.
- Logic that can be tested without a DOM goes in `dns.ts`.
- `components/ui` is shadcn's code (`components.json`), left in its own formatting. `select.tsx` has one local change: it passes the nonce.
- The page's CSP allows only same-origin scripts and styles, so no CDNs. Radix adds a few `<style>` tags, which carry a nonce that changes on every load (`lib/nonce.ts`).
- Rows are sorted when drawn (`sortRows`), by their saved values, so a row never moves while it's edited. New rows stay on top.
- Use `Choice` for a select. It renders its items only while open, because a zone can have hundreds of them.
- In the page, green means added, amber edited and red removed (or about to be). The logo's orange is the accent, for the main action, the focus ring, the selected domain and the bar for unsaved changes; keep it off the record rows. Record types are coloured by family (`TYPE_INK`), in hues none of those use. The setting names inside TXT and CAA values take their type's colour: `valueParts` finds them, and `RecordRow` lays a coloured copy over the text box, which must keep the same font, padding and wrapping. Everything else is neutral.
- Check UI changes in light and dark. `ui/theme.js` sets the theme before the first paint, and `lib/theme.ts` handles the toggle.
- Settings never live in the package folder, which every update replaces.
- `bun add -g github:adraffy/namedrop` keeps the commit in bun's lockfile, so `namedrop upgrade` installs `#<commit>`. To test it, install one commit into a temp `BUN_INSTALL`, push another, and upgrade.

## Namecheap's API

Learned from Namecheap's [Go SDK](https://github.com/namecheap/go-namecheap-sdk) and other clients. Their docs leave most of it out.

- **`setHosts` replaces the whole zone.** A record that isn't sent is deleted. A reply that can't be parsed must be an error, never an empty zone.
- **MX records vanish without an error unless `EmailType` is `MX`.** MXE records need `MXE` (under `MX` they're stored but not served). Leaving `EmailType` out keeps the current mode, so it's sent only when it changes or when there are MX or MXE records.
- **`IsSuccess="false"` can come with `Status="OK"`.** Check both.
- **A network failure during `setHosts` is ambiguous.** The write may have landed, so never retry it automatically or say nothing was saved. The next reload compares the zone with what was sent (`settle` in `store.ts`).
- **SRV records aren't in `getHosts`.** They have their own undocumented calls, `namecheap.domains.dns.getsrvrecords` and `setsrvrecords`. namedrop only reads them, and checks they're still there after a save.
- An automatic TTL reads back as 1799. Hostname targets gain a trailing dot. Compare with `sameRecord`, not `===`.
- HTTP 405 means rate limited (20 requests a minute, 700 an hour, 8000 a day).
- Error 1011150 means the calling IP isn't whitelisted. Only IPv4 can be, so the proxy never uses IPv6. `api.namecheap.com/cdn-cgi/trace` reports the address Namecheap sees.
- SLD and TLD are split at the first dot: `example.co.uk` is `example` and `co.uk`.

## Proxy rules

The key can also buy, transfer and delete domains, so these are load-bearing:

- Listen on `127.0.0.1` only, unless `--lan` is passed. `/config` and `/api` need the token from the link, always.
- Check `Host` on localhost (DNS rebinding), and that `Origin` matches it on every `/api` call (other sites' pages). With `--lan` the host varies, and the token is the guard.
- Allow-list commands *and* their parameters, so the page can't override `Command`, `ApiKey` or `ClientIp`.
- Never send the key to the browser, log it or the parameters (`log.mjs` prints the command and the outcome), echo it in the terminal, or take it as a command-line argument (shell history).
