# Wirefolio

**Record, inspect, and edit browser requests.**

Wirefolio is a Chrome extension for debugging requests from a browser tab. Watch traffic in a side panel, open a larger two-pane window, or pause a request or response to try a change while developing an app.

[Website](https://wirefolio.pages.dev/) · [Download Wirefolio v0.6.0](https://github.com/nullstacks/wirefolio/releases/tag/v0.6.0) · [User guide](docs/usage.md) · [Privacy and permissions](docs/privacy.md) · [Development](docs/development.md)

## Screenshots

**Pop-out inspector** showing an active saved filter, a pinned request, and its formatted JSON response.

![Dark Wirefolio pop-out with the Saved filters panel, a blue pinned request, and the selected JSON response](docs/images/popout.png)

**Chrome side panel** previewing the Waterfall logo captured as an SVG response.

![Light Wirefolio side panel showing an SVG preview and its Copy body button](docs/images/side-panel.png)

## Install from GitHub Releases

You’ll need desktop Chrome 116 or later.

1. Download **wirefolio-v0.6.0-chrome.zip** from the [v0.6.0 release](https://github.com/nullstacks/wirefolio/releases/tag/v0.6.0).
2. Extract the archive to a folder you plan to keep. Check that `manifest.json` is directly inside that folder.
3. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked**.
4. Select the extracted folder, then open a web page.
5. Select Wirefolio from Chrome’s toolbar or Extensions menu and click **Record**.

Pin Wirefolio from Chrome’s Extensions menu for quick access. In Wirefolio, click **Pop out** to open a two-pane window with independent scrolling. [Chrome’s unpacked installation guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

To update, extract the new release into the same extension directory and click **Reload** on the extension’s card in `chrome://extensions`. Keeping the same unpacked extension directory preserves the extension identity and its local settings and pins.

## What you can do

| Task | Where to start |
| --- | --- |
| Capture a page load | Click **Record and reload**. Check the hostname above the request list to confirm the target. |
| Find requests | Combine resource chips with filters such as `status:404`, `method:post`, or `domain:localhost`. Open **Timing** for the phases Chrome reports. |
| Save a filter | Open **Saved filters** to name and reuse the current search and selected chips. |
| Inspect captured content | Open **Headers**, **Payload**, or **Response**. Common source types get syntax coloring. Choose **Preview** for captured HTML, images, audio, and video. |
| Keep a request | Right-click a row and select **Pin request**. The row turns blue. Open **Pinned** to revisit it after clearing the log, closing the tab, or restarting Chrome. |
| Try a change | On a page you control, select an **Intercept** mode and choose **Forward**, **Edit & forward**, or **Block** on a held row. |
| Repeat a change | Use **Rules** to match a route and pre-fill an edit or apply it automatically on future requests. |
| Copy code | Use the **cURL**, **Python**, or **fetch** button in the detail pane or the right-click menu. Choose Requests, HTTPX, or aiohttp in **Settings**. |
| Share capture metadata | Open **Settings → Export HAR → Metadata only** to export origins, methods, statuses, sizes, and timings. |

## Capture and privacy

Recording is explicit and scoped to the displayed tab. Start with **Intercept → Off** for observation. Enabled rules can still apply to matching traffic while manual interception is off.

Wirefolio has no analytics or hosted backend. Pins stay in your Chrome profile and can include captured credentials, URLs, and bodies. Review any export before sharing. [Privacy and permissions](docs/privacy.md)

## Build from source

Use Node.js 24 or another supported release line that meets the dependency requirements.

```bash
git clone https://github.com/nullstacks/wirefolio.git
cd wirefolio
npm ci
npm run build
```

Load the generated `dist/` directory as an unpacked extension. See the [development guide](docs/development.md) for tests and release packaging.

## Support

See [troubleshooting](docs/usage.md#troubleshooting) for DevTools conflicts and missing bodies. When reporting an issue, include your Chrome version and a reproducible example with synthetic data. [GitHub Issues](https://github.com/nullstacks/wirefolio/issues)
