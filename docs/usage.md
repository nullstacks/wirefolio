# User guide

[Back to Wirefolio](../README.md) · [Privacy and permissions](privacy.md)

## Record a tab

1. Open a page you want to inspect and launch Wirefolio. Confirm the hostname above the request list.
2. Click **Record** or **Record and reload** to include the initial page load.
3. Select a row to inspect it. The underline in the time column shows where it falls within the visible capture.
4. Click **Stop recording** when done. **Clear** removes the live log for the displayed tab and keeps paused rows until they are resolved.

**Preserve log** keeps captured rows through navigation. With it off, navigation clears older rows while keeping the new document and paused requests. In the pop-out, drag the divider to resize the two independently scrolling panes.

## Filter and sort

Terms are combined with AND. A leading `-` excludes matches. Resource chips match any selected type, and status chips and text filters narrow the results further.

| Filter | Effect |
| --- | --- |
| `/api/profile` | Finds URLs containing the text |
| `method:post status:404` | Finds POST requests with status 404 |
| `status:5` | Finds HTTP 5xx responses |
| `type:fetch domain:localhost` | Finds Fetch/XHR-group requests from hostnames containing `localhost` |
| `domain:localhost -health` | Excludes URLs containing `health` from matching hostnames |

**Saved filters** beside search saves named combinations of text, resource types, and status chips. Select a name to apply it or use **Delete** to remove it.

Click a column header to sort. In the right-click menu, **Only this domain** and **Hide this domain** replace the text filter with a hostname filter.

## Inspect and pin

- **Headers** shows the captured request and response headers. Click a value to copy it.
- **Payload** shows the request body. **Response** shows the response body and can format JSON. Its source view highlights JSON, HTML, XML, SVG, CSS, and JavaScript. Large responses display as plain text.
- **Preview** opens static HTML or a browser-rendered image, audio, or video from the capture. HTML previews omit scripts, page styles, and external assets. Media requires a complete captured body and a format Chrome supports. Toggle **Enable response previews** in Settings.
- **Timing** shows available DNS, connection, TLS, send, wait, and download timings. **Rules** shows the rules applied to the request.
- Right-click a row and choose **Pin request**. Open **Pinned** to inspect a saved capture, or right-click it and choose **Unpin request** to remove it. Use the live list to forward or block paused traffic.

## Intercept or edit

Use interception on an app you’re developing or a test environment you control.

1. Choose **Requests** to pause before sending, **Responses** to pause before the page receives the response, or **Both**. Manual interception defaults to documents, Fetch, and XHR. **All types** widens the match.
2. Optionally narrow **Hold only URLs matching** in **Settings**. It accepts text, `*` wildcards, and JavaScript regular expressions prefixed with `re:`.
3. Select a held row. **Forward** releases it, **Edit & forward** opens the editor, and **Block** cancels it.
4. Edit a request’s method, URL, headers, or body, or a response’s status, headers, or body. Choose **Forward edited** to apply the changes.
5. Use **Forward all** to release held rows in the displayed tab. **Auto-forward** releases requests after the timeout you select.

Binary, truncated, or unavailable bodies may limit body editing. Headers and status can be changed independently of the response body.

## Save a rule

Open **Rules → Add rule**. Supply a name and URL pattern, then optionally restrict it to specific methods or resource types. Rules match the full URL as a glob unless the pattern starts with `re:`.

For a local test app, match `http://localhost:3000/api/demo*`, restrict it to `GET`, and set the request header `X-Wirefolio-Demo` to `true`. Choose **Hold the request and pre-fill the editor** to review the change. Click **Save rules** to apply it to future requests.

Enabled rules can apply changes or pause traffic with manual interception set to **Off**. Disable rules individually when returning to passive capture. Use **Export JSON** and **Import JSON** to transfer rules, and review imported changes before saving.

## Copy and export

Use **Copy** on a request to generate cURL, Python, or browser `fetch()` code. In **Settings**, choose Bash, Windows PowerShell, or cmd for cURL. For Python, choose **Requests**, **HTTPX**, or **aiohttp (async)**. Install the selected Python library in the environment where you run the copied script. The header option applies to all copy formats.

| HAR mode | What it includes |
| --- | --- |
| **Metadata only** | HTTP origins, methods, status codes, sizes, and timings. Paths, query values, headers, and bodies are omitted. |
| **Full HAR** | Captured URLs, headers, and available bodies for entries in the current tab. Wirefolio asks for confirmation before downloading. |

Both modes export the displayed tab’s capture. Review generated code and downloaded files before sharing. [Privacy and permissions](privacy.md)

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `r` | Start or stop recording |
| `x` | Clear the current capture |
| `j` / `k` or `↑` / `↓` | Move through requests. Arrow keys require focus in the list. |
| `/` | Focus the filter |
| `Enter` | With the request list focused, forward the selected held request or open the selected request in the side panel |
| `c` / `p` / `f` | Copy as cURL, Python, or fetch |
| `Esc` | Back out of the current control |
| `?` | Show shortcuts |
| `Shift+F10` | Open actions for the selected request when the list has focus |

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Capture stopped after opening DevTools | Close DevTools for that tab and choose **Resume capture** or **Record**. Chrome can detach Wirefolio when another debugger takes over. |
| The page appears frozen | Check for a paused request or document. Forward or block it, disable its rule or interception mode, or stop recording. |
| No requests appear | Verify the target hostname, clear filters, and use **Record and reload**. Chrome restricts debugger attachment on pages such as `chrome://` and the Chrome Web Store. |
| A body or preview is unavailable | Chrome may have discarded the body, or it may exceed Wirefolio’s limits. Try recording again. Streamed media, partial responses, and unsupported formats can prevent playback. |
| A pin couldn’t be saved | Pins use local extension storage. Unpin an older request if storage is full, then try again. |

The live list retains up to 2,000 requests per tab. Individual bodies are capped at 2 MiB and share a 100 MiB memory budget. A worker restart can leave older rows with metadata only. This release covers HTTP request and response inspection. WebSocket and SSE frames, HAR import, traffic replay, and throttling are outside its scope.
