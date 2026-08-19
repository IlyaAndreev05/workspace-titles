import Gio from 'gi://Gio';

export function getWorkspaceSettings() {
    const source = Gio.SettingsSchemaSource.get_default();
    const schema = source?.lookup('org.gnome.desktop.wm.preferences', true);
    if (!schema)
        throw new Error('The GNOME workspace-name schema is unavailable');

    return new Gio.Settings({settings_schema: schema});
}

export function defaultWorkspaceName(index) {
    return `Рабочий стол ${index + 1}`;
}

export function workspaceCount(workspaceManager) {
    const count = Number(workspaceManager?.n_workspaces ?? 1);
    return Math.max(1, count);
}

/**
 * Ensure the native key has one entry for every current workspace. Existing
 * non-empty names are copied byte-for-byte; only missing or empty entries are
 * filled.
 */
export function ensureWorkspaceNames(settings, count) {
    const existing = settings.get_strv('workspace-names');
    const names = Array.from({length: Math.max(1, count)}, (_, index) => {
        const value = existing[index];
        return typeof value === 'string' && value.trim().length > 0
            ? value
            : defaultWorkspaceName(index);
    });

    if (existing.length !== names.length || existing.some((value, index) => value !== names[index]))
        settings.set_strv('workspace-names', names);

    return names;
}

export function displayWorkspaceNames(settings, count) {
    const existing = settings.get_strv('workspace-names');
    return Array.from({length: Math.max(1, count)}, (_, index) => {
        const value = existing[index];
        return typeof value === 'string' && value.trim().length > 0
            ? value
            : defaultWorkspaceName(index);
    });
}

export function setWorkspaceName(settings, index, name, count) {
    const names = ensureWorkspaceNames(settings, count);
    const trimmed = typeof name === 'string' ? name.trim() : '';
    names[index] = trimmed || defaultWorkspaceName(index);
    settings.set_strv('workspace-names', names);
    return names[index];
}

export function isDefaultWorkspaceName(name, index) {
    return name === defaultWorkspaceName(index);
}
