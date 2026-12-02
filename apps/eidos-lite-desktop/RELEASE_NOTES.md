## What's new

### Publish HTML pages and static sites

Right-click an HTML file in the Space file tree and choose **Publish…** to share the page with its linked images and other supported resources. To share a whole site, choose its build folder instead. The folder needs an `index.html` at its root. Publish shows the public address before you confirm.

Free and Pro accounts can publish static sites. Update a site from the same folder to keep its address. Pro subscribers can also claim up to five named `eidos.ink` subdomains across their sites and choose a primary address in the site details.

### Use math and JSON in Formula fields

Calculate square roots, powers, logarithms and trigonometric functions directly from your records. For example, `SQRT("Area")` recalculates when you edit the source field. Use `JSON_VALID` and `JSON_ERROR_POSITION` to check JSON text, or build JSON text with `JSON_ARRAY`, `JSON_OBJECT` and `JSON_QUOTE`.

## Improvements

- **Manage publications.** Search and filter your published files, sites and forms in Publish. Open a site’s details to manage its addresses, or open a form linked to the current Space to collect responses.
- **Finish signing in.** The browser callback now shows a clear success or failure message and tells you when you can close the tab and return to Lite.

## Bug fixes

- Restored `CEIL`, `CEILING` and `FLOOR` in the native Formula runtime.
