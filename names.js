import Gio from 'gi://Gio';

const identity = text => text;

export function getWorkspaceSettings() {
    const source = Gio.SettingsSchemaSource.get_default();
    const schema = source?.lookup('org.gnome.desktop.wm.preferences', true);
    if (!schema)
        throw new Error('The GNOME workspace-name schema is unavailable');

    return new Gio.Settings({settings_schema: schema});
}

export function defaultWorkspaceName(index, translate = identity) {
    return translate('Workspace %d').replace('%d', String(index + 1));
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
export function ensureWorkspaceNames(settings, count, translate = identity) {
    const existing = settings.get_strv('workspace-names');
    const names = Array.from({length: Math.max(1, count)}, (_, index) => {
        const value = existing[index];
        return typeof value === 'string' && value.trim().length > 0
            ? value
            : defaultWorkspaceName(index, translate);
    });

    if (existing.length !== names.length || existing.some((value, index) => value !== names[index]))
        settings.set_strv('workspace-names', names);

    return names;
}

export function displayWorkspaceNames(settings, count, translate = identity) {
    const existing = settings.get_strv('workspace-names');
    return Array.from({length: Math.max(1, count)}, (_, index) => {
        const value = existing[index];
        return typeof value === 'string' && value.trim().length > 0
            ? value
            : defaultWorkspaceName(index, translate);
    });
}

function normalizedLockedIndexes(settings) {
    let stored;
    try {
        stored = settings.get_strv('locked-workspaces');
    } catch (_) {
        return [];
    }
    return [...new Set(stored.map(value => Number(value))
        .filter(value => Number.isInteger(value) && value >= 0))]
        .sort((a, b) => a - b);
}

/** Return the zero-based indexes locked against AI replacement. */
export function lockedWorkspaceIndexes(settings) {
    return normalizedLockedIndexes(settings);
}

export function isWorkspaceLocked(settings, index) {
    return normalizedLockedIndexes(settings).includes(Number(index));
}

export function setWorkspaceLocked(settings, index, locked) {
    const workspaceIndex = Number(index);
    if (!Number.isInteger(workspaceIndex) || workspaceIndex < 0)
        return normalizedLockedIndexes(settings);

    const indexes = normalizedLockedIndexes(settings).filter(value => value !== workspaceIndex);
    if (locked)
        indexes.push(workspaceIndex);
    indexes.sort((a, b) => a - b);
    const values = indexes.map(value => String(value));
    try {
        const current = settings.get_strv('locked-workspaces');
        if (current.length !== values.length || current.some((value, position) => value !== values[position]))
            settings.set_strv('locked-workspaces', values);
    } catch (_) {
        // Older schemas may not expose the optional extension key.
    }
    return indexes;
}

/**
 * Store a name in GNOME's native setting. Manual callers lock the workspace
 * by default; AI callers pass {lock: false} so generated names stay eligible
 * for later automatic refreshes.
 */
export function setWorkspaceName(settings, index, name, count, options = {}, translate = identity) {
    const names = ensureWorkspaceNames(settings, count, translate);
    const trimmed = typeof name === 'string' ? name.trim() : '';
    names[index] = trimmed || defaultWorkspaceName(index, translate);
    settings.set_strv('workspace-names', names);
    if (options.lock !== false)
        setWorkspaceLocked(settings, index, true);
    return names[index];
}

export function isDefaultWorkspaceName(name, index, translate = identity) {
    const number = String(index + 1);
    return name === defaultWorkspaceName(index, translate) ||
        name === `Workspace ${number}` ||
        name === `Рабочий стол ${number}`;
}
