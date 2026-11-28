# Privacy and permissions

[Back to Wirefolio](../README.md) · [User guide](usage.md)

Wirefolio has no analytics, account service, or hosted backend. It captures requests from tabs you explicitly start recording. If you forward a request with edits, Chrome sends it as part of the inspected tab’s normal network activity.

## Data on your device

| Data | Where it goes |
| --- | --- |
| Live captures | The extension worker keeps rows and available bodies in memory. Chrome session storage keeps a limited metadata mirror to help recover recent rows after worker restarts. |
| Pinned requests | Local extension storage retains the captured details and available bodies through Chrome restarts. Unpin a request to remove its saved copy. |
| Rules and capture settings | Local extension storage. Rules can include header values or body templates you enter. |
| Panel preferences | The Wirefolio interface’s local storage, including theme, preview preference, and cURL shell. |
| Copies and exports | Copied content goes to your clipboard. HAR files and rule JSON download to your device when you export them. |

Clearing the live log leaves pinned entries available. Removing an entry from Wirefolio cannot remove copies already saved to a file or shared elsewhere.

## Sharing captures

Full URLs, cookies, authorization headers, and payloads may contain sensitive data. Review **Full HAR**, generated code, cloned headers, and rule JSON before sharing them. Use synthetic traffic in public issue reports.

**Metadata only** HAR omits URL paths and query values, headers, and bodies. It still includes origins, methods, HTTP status codes, sizes, and timing information. Review those fields before sharing an export outside your team.

The HTML preview uses a restricted static view. Image and media previews render local captured bytes. Wirefolio does not fetch external page assets for previews.

## Chrome permissions

| Permission | Purpose |
| --- | --- |
| `debugger` | Attach Chrome DevTools Protocol to the recorded tab to observe traffic, read captured bodies, and handle interception. |
| `tabs` and `activeTab` | Identify the tab, display its hostname, and support toolbar actions tied to it. |
| `sidePanel` | Open the Wirefolio side panel. |
| `storage` | Save pins, rules, settings, and the session metadata mirror. |
| `alarms` | Support background wakeups during capture. |
| `contextMenus` | Add the extension toolbar menu actions. |
| `clipboardWrite` | Copy request details and code when you choose a Copy action. |

The manifest declares no host permissions. [Chrome debugger API](https://developer.chrome.com/docs/extensions/reference/api/debugger) · [Chrome extension storage](https://developer.chrome.com/docs/extensions/reference/api/storage)
