# Workspace Titles

A GNOME Shell extension that gives each workspace a durable name. Names are stored in GNOME's native `org.gnome.desktop.wm.preferences` `workspace-names` key, so other workspace tools can use the same names.

## Install

The repository root is a packable GNOME extension:

```sh
gnome-extensions pack --force --extra-source=ai.js --extra-source=names.js
# Install the generated workspace-titles@ilya.shell-extension.zip with GNOME Extensions
```

After installing, enable **Workspace Titles** in Extensions. The extension targets GNOME Shell 45 through 50. A distribution package may need to compile the XML schema under `schemas/` during installation.

## Use

- The top-panel **Workspace Titles** indicator shows the active workspace name. It is placed in the left panel box by default; Preferences can move it to the center or right box.
- Open the indicator menu to rename any workspace, rename the active workspace, or run **Generate with AI…** manually.
- Preferences also provide editable rows for the names and a per-workspace Generate with AI button.
- Empty native names are filled as `Рабочий стол N` (one-based). Existing non-empty custom names are never replaced.
- In the standard Super Overview, a title is overlaid on each workspace thumbnail. The overlay is refreshed when names or workspace count changes. GNOME's thumbnail objects are private Shell internals, so the overlay is skipped rather than breaking the Overview if a future Shell changes those internals.

## AI naming and privacy

AI naming is disabled by default. It uses an OpenAI-compatible HTTPS chat-completions endpoint and the configured provider, endpoint, model, prompt, and optional API key. If the API-key setting is empty, the extension checks the matching process environment variable: `OPENAI_API_KEY` for OpenAI/custom, `DEEPSEEK_API_KEY` for DeepSeek, or `OPENROUTER_API_KEY` for OpenRouter.

When enabled or manually requested, the request context contains only the selected workspace number and (according to the two context switches) window manager classes and visible window titles. It does **not** read arbitrary application contents, take screenshots, inspect documents, or collect clipboard data. Window titles can contain sensitive information; disable **Include window titles** when that is not acceptable. Screenshots/content capture is intentionally not implemented.

The API key is never displayed in extension notifications or logs. HTTPS is required. A missing key, rejected request, malformed response, or network failure produces a non-fatal error notification/status and leaves the current workspace name unchanged.

## Limitations

- The Overview label attachment uses GNOME Shell's private thumbnail object paths and is guarded for compatibility; an unrecognized GNOME version may show no overlays while the panel and naming controls continue to work.
- Preferences runs outside the Shell process and therefore has no window metadata for its per-row AI buttons; those requests use workspace number only. The panel action supplies the active workspace's allowed metadata.
- No AI request is made unless the user presses Generate with AI or explicitly enables automatic naming.

## GNOME search and browser tabs

GNOME SearchProvider2 can expose results in the Super search, but GNOME Shell cannot enumerate Chrome/Firefox tabs directly under Wayland. A future tab-search mode needs a browser companion extension and a local D-Bus/native-messaging bridge that supplies tab titles and URLs; the current release does not pretend to search tabs or send their contents.
