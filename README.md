# AirMessage for web

This fork connects a modern browser to Messages on your Mac through [AirMessage Server](https://github.com/kolyaventuri/airmessage-server/tree/feature/modernize-airmessage-server). The browser talks only to a bridge on your computer, which opens a direct TCP connection to the Mac you configure. AirMessage has no hosted sign-in, relay, third-party analytics or crash reporting. Messages and optional FaceTime calls still use Apple’s services.

## Setup

1. On the Mac, sign in to Messages and open [AirMessage Server](https://github.com/kolyaventuri/airmessage-server/tree/feature/modernize-airmessage-server#set-up-a-direct-connection). Choose **Set Server Password…**, set a unique server password, and grant the server Full Disk Access and permission to automate Messages. Restart it if prompted.
2. On the computer running the browser, install Node.js 26 LTS and pnpm 12. From this repository, run the following commands.

   ```sh
   pnpm install --frozen-lockfile
   pnpm start
   ```

3. Open [localhost:8080](http://localhost:8080) and enter your **AirMessage Server password**. By default, the web client expects the Mac to be the same computer. If the Mac is elsewhere on your private network, set its address as described below.

To start a conversation, choose **+**, enter a phone number or email address, press Enter and choose **Done**. You can message existing groups. Create new groups in Messages on the Mac first. Enable desktop notifications from **More options** if desired.

### Connecting from another computer

Browsers cannot open a raw TCP socket to the Mac. The development and preview servers include a local WebSocket bridge at `/airmessage`. The browser handles AirMessage authentication and encryption. The bridge forwards binary frames to a single TCP destination configured by the person running it.

On the computer running pnpm, create `.env.local` next to `package.json` and restart the web server. Substitute the address and port of your Mac.

```dotenv
AIRMESSAGE_HOST=macbook.local
AIRMESSAGE_PORT=1359
```

The defaults are `127.0.0.1` and `1359`. Use a trusted LAN or VPN. Keep the Mac's TCP listener off the public internet. The bridge checks the local peer address, HTTP host and browser origin. It only accepts same-origin connections from loopback. Run it on the browser's computer and keep Vite bound to localhost. A static copy of `build/` has no TCP bridge.

If the Mac is unreachable, check the address, port, firewall and server status. If the password is rejected, check the password configured in AirMessage Server. Choose **Disconnect** to end the session. The client keeps the server key in memory and stores a random installation identifier in local storage. Reloading the page requires entering the password again.

## Upgrading an existing installation

Update both apps. Existing direct installations of the Mac fork keep their settings. Otherwise, set a server password when prompted. The bridge only reads the host and port shown in [.env.example](.env.example). Remove unused settings from old environment files. If reusing an older web origin, clear its site data once to remove stored credentials and cached builds. This also resets the browser’s installation identifier.

## Development and verification

The [October 2022 baseline](https://github.com/kolyaventuri/airmessage-web/commit/81c65b4068f56db25cb608ae9378c32ae4fe79fb) used React 18, Material UI 5, TypeScript 4.8, webpack and Jest. This fork uses React 19, Material UI 9, Vite 8, Vitest 5 and ESLint 10. TypeScript 7 runs the type check. The lint parser uses the TypeScript 6 compatibility package. The client supports AirMessage 5.5 and retains 5.4 compatibility.

| Command | Purpose |
| --- | --- |
| `pnpm start` | Start development on localhost port 8080 with the direct bridge |
| `pnpm start-secure` | Start HTTPS development with local `webpack.key` and `webpack.crt` files |
| `pnpm check` | Run ESLint, Vitest, type checking and the production build |
| `pnpm build` | Type-check and write the production PWA to `build/` |
| `pnpm preview` | Serve the built app locally with the bridge |
| `pnpm run test:browser` | Exercise the built app in an installed Google Chrome with a temporary profile |
| `pnpm run test:browser --dev` | Exercise the development app with React Strict Mode |
| `pnpm audit` | Check the lockfile against current package advisories |

Tests use protocol fixtures from the Swift fork, disposable loopback listeners and synthetic conversations. The browser test checks password rejection, encrypted history and sending, conversation isolation, reconnects, narrow layouts and disconnect. It checks that HTTP requests and WebSocket connections stay on the local origin. The production test also reloads the app shell offline. Messages require a connected Mac.

Before distribution, use a dedicated test account to verify real Messages permissions, delivery, attachment transfers, notifications and reconnection after the Mac sleeps. Test experimental FaceTime features separately if enabled.
