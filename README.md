# Workspace Titles

A GNOME Shell extension that gives each workspace a durable name. Names are stored in GNOME's native `org.gnome.desktop.wm.preferences` `workspace-names` key, so other workspace tools can use the same names.

## Install

The repository root is a packable GNOME extension. Compile the schema and
Russian catalog before packing:

```sh
glib-compile-schemas schemas
gnome-extensions pack --force \
  --podir=po --gettext-domain=workspace-titles \
  --extra-source=ai.js --extra-source=names.js
# Install the generated workspace-titles@ilya.shell-extension.zip with GNOME Extensions
```

After installing, enable **Workspace Titles** in Extensions. The extension
targets GNOME Shell 45 through 50 and uses gettext domain `workspace-titles`
for English source strings and the bundled Russian catalog.

## Use

- The top-panel **Workspace Titles** indicator shows the active workspace name.
  It is placed in the left panel box by default; Preferences can move it to
  the center or right box.
- Compact pencil and AI buttons are available directly in the panel. Opening
  the indicator shows every workspace with edit, AI-generate, and lock/unlock
  controls. AI is disabled for a locked workspace.
- Preferences provide editable name rows, the same lock-aware AI controls,
  automatic naming, and an interval from 60 seconds to 24 hours (300 seconds
  by default).
- Manual editing locks a workspace automatically. AI-generated names do not
  lock it, so automatic naming can continue until the user locks it.
- Empty native names use the localized `Workspace N` / `Рабочий стол N`
  default (one-based). Existing non-empty custom names are never replaced.
- In the standard Super Overview, workspace thumbnails receive a larger
  layout and a prominent title overlay. The overlay is refreshed when names
  or workspace count changes.

## AI naming and privacy

Automatic naming is enabled by default but remains quiet when no API key is
configured. It uses an OpenAI-compatible HTTPS chat-completions endpoint and
the configured provider, endpoint, model, prompt, and optional API key. If the
API-key setting is empty, the extension checks the matching process environment
variable: `OPENAI_API_KEY` for OpenAI/custom, `DEEPSEEK_API_KEY` for DeepSeek,
or `OPENROUTER_API_KEY` for OpenRouter.

When enabled or manually requested, the request context contains only the
selected workspace number and (according to the two context switches) window
manager classes and visible window titles. It does **not** read arbitrary
application contents, take screenshots, inspect documents, or collect
clipboard data. Window titles can contain sensitive information; disable
**Include window titles** when that is not acceptable.

The API key is never displayed in extension notifications or logs. HTTPS is
required. A missing key, rejected request, malformed response, or network
failure leaves the current workspace name unchanged.

## Limitations

- The Overview attachment uses GNOME Shell's private thumbnail object paths and
  is guarded for compatibility; an unrecognized Shell version may show no
  overlay while panel and naming controls continue to work.
- Preferences runs outside the Shell process and therefore has no window
  metadata for its per-row AI buttons; those requests use workspace number
  only. The panel action supplies the active workspace's allowed metadata.
- Automatic generation checks all eligible workspaces on the configured
  interval. It never changes a non-default name or a locked workspace.

## GNOME search and browser tabs

GNOME SearchProvider2 can expose results in the Super search, but GNOME Shell cannot enumerate Chrome/Firefox tabs directly under Wayland. A future tab-search mode needs a browser companion extension and a local D-Bus/native-messaging bridge that supplies tab titles and URLs; the current release does not pretend to search tabs or send their contents.
