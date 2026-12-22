# namedrop

A better editor for Namecheap DNS records. Run one command, and edit any of your domains in a single page: change records in place, review the difference, save.

- All of a domain's records in one table, with every domain a click away.
- Nothing is sent until you've seen exactly what will be added, edited and removed.
- Checks values as you type, and turns a pasted `_acme.example.com` into `_acme`, so it doesn't become `_acme.example.com.example.com`.
- Notices if a domain changed after you opened it, instead of overwriting it.
- Keeps a copy of the old records before each save, so you can go back.
- Your API key stays on your machine and out of the browser.

## Requirements

- [Bun](https://bun.sh) 1.2 or newer
- A Namecheap account with [API access](https://ap.www.namecheap.com/settings/tools/apiaccess/). Namecheap [asks for](https://www.namecheap.com/support/api/intro/) 20 domains, a $50 balance, or $50 spent in the last two years.

## Install

```sh
bun add -g github:adraffy/namedrop     # install
namedrop                               # launch
bun remove -g @adraffy/namedrop        # uninstall
```

To update, remove it and install it again. Running the install command alone keeps the version you have. Your settings aren't touched.

If `namedrop` isn't found after installing, add Bun's global bin folder to your `PATH`: `export PATH="$HOME/.bun/bin:$PATH"`.

Uninstalling leaves your settings, including the API key, in `~/.config/namedrop`. Delete that folder to remove them too.

## Usage

```sh
namedrop --demo     # try it on a fake account, with no API key
namedrop            # edit your own domains
```

The first launch opens a setup page with the three steps: turn on API access, whitelist the IP address it shows you, and put your username and key in `~/.config/namedrop/.env`.

| Option | |
|---|---|
| `--demo` | Use a fake account. Nothing is sent to Namecheap. |
| `--port <n>` | Port. Default: 5380, or 5381 for `--demo`. |
| `--open` / `--no-open` | Open the browser. Default: yes, unless running over SSH. |

In the page, `/` finds a domain, `N` adds a record, and `⌘S` or `Ctrl+S` reviews your changes.

### Settings

Settings are read from `$NAMEDROP_CONFIG_DIR/.env` when set, else `$XDG_CONFIG_HOME/namedrop/.env`, else `~/.config/namedrop/.env`. Shell variables win over the file.

| Variable | |
|---|---|
| `NAMECHEAP_API_USER` | Your Namecheap username. |
| `NAMECHEAP_API_KEY` | Your API key. |
| `NAMECHEAP_USERNAME` | Account to act on, if it isn't the API user. |
| `NAMECHEAP_CLIENT_IP` | Whitelisted IPv4 address, if detection gets it wrong. |
| `NAMECHEAP_SANDBOX` | `1` to use Namecheap's sandbox. |

## How it works

Namecheap's API doesn't allow calls from a web page, so `namedrop` runs a small server that serves the page and passes on four DNS commands, adding your key. It listens on `127.0.0.1` only and refuses every other command, so the page can't buy, transfer or delete a domain.

Namecheap also has no way to change one record: every save replaces the whole zone. So each save re-reads the zone and stops if it changed, keeps a copy of the old records in your browser (**History**), sends every record, then reads the zone back and lists anything that differs.

## Limits

- SRV records are shown but can't be edited. Namecheap keeps them behind a separate, undocumented call.
- Namecheap allows 20 API requests a minute. Opening a domain uses 2 and saving uses 4.
- If your IP address changes, whitelist the new one.
- History is kept per browser and per port.

## Development

```sh
bun install
bun run try         # run your checkout on the fake account
bun test
bun run check       # Biome: lint and formatting (bun run fix applies fixes)
```

## License

[MIT](LICENSE)
