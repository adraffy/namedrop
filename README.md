<p align="center">
  <img src="ui/icon.svg" width="128" height="128" alt="namedrop icon">
</p>

# namedrop

A better editor for Namecheap DNS records. Run one command, and edit any of your domains in a single page: change records in place, review the difference, save.

- All of a domain's records in one table, with every domain a click away.
- Nothing is sent until you've seen exactly what will be added, edited and removed.
- Checks values as you type, and turns a pasted `_acme.example.com` into `_acme`, so it doesn't become `_acme.example.com.example.com`.
- Notices if a domain changed after you opened it, instead of overwriting it.
- Keeps a copy of the old records before each save, so you can go back.
- Your API key goes in your system keychain, and never reaches the browser.

## Requirements

- [Bun](https://bun.sh) 1.2 or newer
- Namecheap account with [API access](https://ap.www.namecheap.com/settings/tools/apiaccess/)
  - [Requires](https://www.namecheap.com/support/api/intro/) one of: 20 domains, a $50 balance, or $50 spent in the last two years

## Install

```sh
bun add -g github:adraffy/namedrop     # install
namedrop                               # launch
namedrop upgrade                       # update to the latest commit on main
namedrop version                       # show which version (and commit) you're running
namedrop logout                        # forget your API key, before uninstalling
bun remove -g @adraffy/namedrop        # uninstall
```

Update with `namedrop upgrade`. Running the install command again keeps the version you have.

If `namedrop` isn't found after installing, add Bun's global bin folder to your `PATH`: `export PATH="$HOME/.bun/bin:$PATH"`.

## Usage

```sh
namedrop --demo     # try it on a fake account, with no API key
namedrop            # edit your own domains
```

The first launch asks for your Namecheap username and API key, and shows the IP address to whitelist. It checks them with Namecheap before saving.

```sh
namedrop login      # change the username or key
namedrop logout     # forget them
```

| Option | |
|---|---|
| `--demo` | Use a fake account. Nothing is sent to Namecheap. |
| `--lan` | Also listen on your network, and print this machine's LAN link (e.g. `http://192.168.1.20:5380/#t=…`). |
| `--port <n>` | Port. Default: 5380, or 5381 for `--demo`. |
| `--open` / `--no-open` | Open the browser. Default: yes, unless running over SSH. |

The link namedrop prints ends in a token that changes on every launch. The page only works through that link.

In the page, `/` finds a domain, `N` adds a record, and `⌘S` or `Ctrl+S` reviews your changes.

### On another machine

- **SSH tunnel** (recommended): run `ssh -N -L 5380:127.0.0.1:5380 <server>`, then open the printed `localhost` link on your machine.
- **`--lan`** listens on every network interface. Anyone who can reach the port *and* has the link can edit your DNS. The link and your records travel over plain `http://`, so only use it on a network you trust.

### Settings

`namedrop login` puts the key in the macOS Keychain, Windows Credential Manager or your Linux keyring. Where there isn't one, it goes in the settings file, readable only by you. A program running as you may still be able to read either.

Everything else, including your username, is in a settings file: `$NAMEDROP_CONFIG_DIR/.env` when set, else `$XDG_CONFIG_HOME/namedrop/.env`, else `~/.config/namedrop/.env`. Shell variables win over the file, and the file wins over the keychain.

| Variable | |
|---|---|
| `NAMECHEAP_API_USER` | Your Namecheap username. |
| `NAMECHEAP_API_KEY` | Your API key, if you'd rather not use the keychain. |
| `NAMECHEAP_USERNAME` | Account to act on, if it isn't the API user. |
| `NAMECHEAP_CLIENT_IP` | Whitelisted IPv4 address, if detection gets it wrong. |
| `NAMECHEAP_SANDBOX` | `1` to use Namecheap's sandbox. |

## How it works

Namecheap's API doesn't allow calls from a web page, so `namedrop` runs a small server that serves the page and passes on four DNS commands, adding your key. It listens on `127.0.0.1` only (unless you pass `--lan`), requires the token from the link, and refuses every other command, so the page can't buy, transfer or delete a domain.

Namecheap also has no way to change one record: every save replaces the whole zone. So each save re-reads the zone and stops if it changed, sends every record, then reads the zone back and lists anything that differs. **Undo save** then brings the old records back for you to review and save.

## Limits

- SRV records are shown but can't be edited. Namecheap keeps them behind a separate, undocumented call.
- Namecheap allows 20 API requests a minute. Opening a domain uses 2 and saving uses 4.
- If your IP address changes, whitelist the new one.
- Undo covers the last save to each domain, until you close or reload the page.

## Development

```sh
bun install
bun run try         # run your checkout on the fake account
bun test
bun run check       # Biome and TypeScript (bun run fix applies Biome's fixes)
```

## License

[MIT](LICENSE)
