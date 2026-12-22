# AGENTS.md

Notes for coding agents working on namedrop. User-facing docs are in [README.md](README.md).

namedrop is a local web page for editing Namecheap DNS records, served by a small proxy that holds the API key.

## Commands

```sh
bun install
bun run try                    # this checkout on a fake account
bun test
bun run check                  # Biome (bun run fix applies fixes)
```

Run `bun run check` and `bun test` before calling work done, and look at UI changes in a real browser at desktop and phone widths. When running without `--demo`, set `NAMEDROP_CONFIG_DIR` to a temp folder so real keys stay out of it, and pass `--no-open --port <n>`.

Never test a write against a real domain. `src/mock.mjs` is what `--demo` and the tests talk to.

## Layout

```
src/
  cli.mjs           arg parsing, opening the browser
  config.mjs        the settings file (~/.config/namedrop/.env)
  server.mjs        static files, /config, and /api: the proxy and its allow-list
  mock.mjs          in-memory Namecheap for --demo and tests
  public/dns.js     zone logic with no DOM: validate, diff, rebase, encode
  public/app.js     the page
  public/style.css
test/
```

## Conventions

- No runtime dependencies and no build step. The browser loads `src/public` as is, so it's plain JavaScript. Biome is the only dev dependency.
- Logic that can be tested without a DOM goes in `dns.js`.
- The page's CSP allows only same-origin scripts and styles: no inline `style` attributes, no CDNs.
- In the page, colour means something: green added, amber edited, red removed. Everything else is monochrome.
- Settings never live in the package folder, which every update replaces.

## Namecheap's API

Learned from Namecheap's [Go SDK](https://github.com/namecheap/go-namecheap-sdk) and other clients. Their docs leave most of it out.

- **`setHosts` replaces the whole zone.** A record that isn't sent is deleted. A reply that can't be parsed must be an error, never an empty zone.
- **MX records vanish without an error unless `EmailType` is `MX`.** MXE records need `MXE` (under `MX` they're stored but not served). Leaving `EmailType` out keeps the current mode, so it's sent only when it changes or when there are MX or MXE records.
- **`IsSuccess="false"` can come with `Status="OK"`.** Check both.
- **A network failure during `setHosts` is ambiguous.** The write may have landed, so never retry it automatically or say nothing was saved.
- **SRV records aren't in `getHosts`.** They have their own undocumented calls, `namecheap.domains.dns.getsrvrecords` and `setsrvrecords`. namedrop only reads them, and checks they're still there after a save.
- An automatic TTL reads back as 1799. Hostname targets gain a trailing dot. Compare with `sameRecord`, not `===`.
- HTTP 405 means rate limited (20 requests a minute, 700 an hour, 8000 a day).
- Error 1011150 means the calling IP isn't whitelisted. Only IPv4 can be, so the proxy never uses IPv6. `api.namecheap.com/cdn-cgi/trace` reports the address Namecheap sees.
- SLD and TLD are split at the first dot: `example.co.uk` is `example` and `co.uk`.

## Proxy rules

The key can also buy, transfer and delete domains, so these are load-bearing:

- Listen on `127.0.0.1` only. Check `Host` (DNS rebinding) and `Origin` (other sites' pages) on every request to `/api`.
- Allow-list commands *and* their parameters, so the page can't override `Command`, `ApiKey` or `ClientIp`.
- Never send the key to the browser or log parameters.
