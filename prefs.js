import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {generateWorkspaceName} from './ai.js';
import {
    defaultWorkspaceName,
    displayWorkspaceNames,
    getWorkspaceSettings,
    isWorkspaceLocked,
    lockedWorkspaceIndexes,
    setWorkspaceLocked,
    setWorkspaceName,
} from './names.js';


export default class WorkspaceTitlesPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        this._window = window;
        this._settings = this.getSettings();
        try { this._workspaceSettings = getWorkspaceSettings(); } catch (_) { this._workspaceSettings = null; }
        window.set_default_size(720, 720);
        const page = new Adw.PreferencesPage({title: _('Workspace Titles'), icon_name: 'view-grid-symbolic'});
        window.add(page);
        this._addGeneralGroup(page);
        this._addNamesGroup(page);
        this._addAiGroup(page);
    }

    _addGeneralGroup(page) {
        const group = new Adw.PreferencesGroup({
            title: _('General'),
            description: _('Names use GNOME’s native workspace-names setting.'),
        });
        page.add(group);
        const panelRow = new Adw.ComboRow({
            title: _('Panel position'),
            subtitle: _('The indicator defaults to the left panel box.'),
        });
        panelRow.set_model(Gtk.StringList.new([
            _('Left panel box'),
            _('Center panel box'),
            _('Right panel box'),
        ]));
        const values = ['left', 'center', 'right'];
        const sync = () => panelRow.set_selected(Math.max(0, values.indexOf(this._settings.get_string('panel-position'))));
        panelRow.connect('notify::selected', () => this._settings.set_string('panel-position', values[panelRow.get_selected()] ?? 'left'));
        this._settings.connect('changed::panel-position', sync);
        sync();
        group.add(panelRow);

        const autoRow = new Adw.SwitchRow({
            title: _('Automatically generate names'),
            subtitle: _('Only default-named, unlocked workspaces are changed automatically.'),
        });
        this._settings.bind('auto-name', autoRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(autoRow);

        const intervalAdjustment = new Gtk.Adjustment({
            lower: 60,
            upper: 86400,
            step_increment: 60,
            page_increment: 300,
            value: this._settings.get_uint('auto-name-interval'),
        });
        const intervalRow = new Adw.SpinRow({
            title: _('Automatic naming interval'),
            subtitle: _('How often to check every eligible workspace (in seconds).'),
            adjustment: intervalAdjustment,
        });
        const syncInterval = () => {
            const value = Math.max(60, Math.min(86400, this._settings.get_uint('auto-name-interval')));
            if (Math.round(intervalRow.get_value()) !== value)
                intervalRow.set_value(value);
        };
        intervalRow.connect('notify::value', () => {
            const value = Math.max(60, Math.min(86400, Math.round(intervalRow.get_value())));
            if (value !== this._settings.get_uint('auto-name-interval'))
                this._settings.set_uint('auto-name-interval', value);
        });
        this._settings.connect('changed::auto-name-interval', syncInterval);
        syncInterval();
        group.add(intervalRow);
    }

    _addNamesGroup(page) {
        this._namesGroup = new Adw.PreferencesGroup({
            title: _('Workspace names'),
            description: _('Blank names become Workspace N. Custom names are preserved.'),
        });
        page.add(this._namesGroup);
        this._nameRows = [];
        this._rebuildNameRows();
        this._settings.connect('changed::locked-workspaces', () => this._syncNameRows());
        const refresh = new Gtk.Button({label: _('Refresh workspace list')});
        refresh.add_css_class('suggested-action');
        refresh.connect('clicked', () => this._rebuildNameRows());
        this._namesGroup.add(refresh);
    }

    _workspaceNames() {
        if (!this._workspaceSettings)
            return [defaultWorkspaceName(0, _)];
        const stored = this._workspaceSettings.get_strv('workspace-names');
        if (stored.length === 0) {
            this._workspaceSettings.set_strv('workspace-names', [defaultWorkspaceName(0, _)]);
            return [defaultWorkspaceName(0, _)];
        }
        return displayWorkspaceNames(this._workspaceSettings, stored.length, _);
    }

    _rebuildNameRows() {
        if (!this._namesGroup)
            return;
        for (const row of this._nameRows)
            this._namesGroup.remove(row);
        this._nameRows = [];
        const names = this._workspaceNames();
        names.forEach((name, index) => {
            const row = new Adw.EntryRow({
                title: _('Workspace %d').replace('%d', String(index + 1)),
                text: name,
                show_apply_button: false,
            });
            row.set_tooltip_text(_('Saved in org.gnome.desktop.wm.preferences/workspace-names'));
            row._workspaceTitlesUpdating = false;
            row.connect('changed', () => {
                if (!this._workspaceSettings || row._workspaceTitlesUpdating)
                    return;
                setWorkspaceName(this._workspaceSettings, index, row.get_text(), names.length, {}, _);
                setWorkspaceLocked(this._settings, index, true);
                this._syncNameRow(index, row);
            });

            const edit = new Gtk.Button({icon_name: 'document-edit-symbolic', tooltip_text: _('Edit workspace name')});
            edit.add_css_class('flat');
            edit.connect('clicked', () => {
                row.grab_focus();
                row.select_region(0, -1);
            });

            const generate = new Gtk.Button({icon_name: 'sparkle-symbolic', tooltip_text: _('Generate with AI')});
            generate.add_css_class('flat');
            generate.connect('clicked', () => this._generateForRow(index, row, names.length));

            const lock = new Gtk.Button({icon_name: 'lock-open-symbolic', tooltip_text: _('Lock workspace name')});
            lock.add_css_class('flat');
            lock.connect('clicked', () => {
                setWorkspaceLocked(this._settings, index, !isWorkspaceLocked(this._settings, index));
                this._syncNameRow(index, row);
            });

            row._workspaceTitlesEditButton = edit;
            row._workspaceTitlesAiButton = generate;
            row._workspaceTitlesLockButton = lock;
            row.add_suffix(edit);
            row.add_suffix(generate);
            row.add_suffix(lock);
            this._namesGroup.add(row);
            this._nameRows.push(row);
            this._syncNameRow(index, row);
        });
    }

    _syncNameRow(index, row) {
        const locked = isWorkspaceLocked(this._settings, index);
        row._workspaceTitlesAiButton?.set_sensitive(!locked);
        row._workspaceTitlesLockButton?.set_icon_name(locked ? 'lock-symbolic' : 'lock-open-symbolic');
        row._workspaceTitlesLockButton?.set_tooltip_text(locked ? _('Unlock workspace name') : _('Lock workspace name'));
    }

    _syncNameRows() {
        const locked = new Set(lockedWorkspaceIndexes(this._settings));
        for (const row of this._nameRows) {
            const index = this._nameRows.indexOf(row);
            row._workspaceTitlesAiButton?.set_sensitive(!locked.has(index));
            row._workspaceTitlesLockButton?.set_icon_name(locked.has(index) ? 'lock-symbolic' : 'lock-open-symbolic');
            row._workspaceTitlesLockButton?.set_tooltip_text(locked.has(index) ? _('Unlock workspace name') : _('Lock workspace name'));
        }
    }

    _addAiGroup(page) {
        const group = new Adw.PreferencesGroup({
            title: _('AI naming'),
            description: _('Only WM classes and visible window titles are sent. Screenshots and application contents are never collected.'),
        });
        page.add(group);
        const provider = new Adw.ComboRow({title: _('Provider')});
        provider.set_model(Gtk.StringList.new([_('OpenAI'), _('DeepSeek'), _('OpenRouter'), _('Custom')]));
        const providerValues = ['openai', 'deepseek', 'openrouter', 'custom'];
        const syncProvider = () => provider.set_selected(Math.max(0, providerValues.indexOf(this._settings.get_string('provider'))));
        provider.connect('notify::selected', () => this._settings.set_string('provider', providerValues[provider.get_selected()] ?? 'custom'));
        this._settings.connect('changed::provider', syncProvider);
        syncProvider();
        group.add(provider);
        const endpoint = new Adw.EntryRow({title: _('HTTPS endpoint')});
        this._settings.bind('endpoint', endpoint, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(endpoint);
        const model = new Adw.EntryRow({title: _('Model')});
        this._settings.bind('model', model, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(model);
        const key = new Adw.EntryRow({title: _('API key')});
        key.set_visibility(false);
        key.set_tooltip_text(_('Stored locally; never shown in notifications or logs.'));
        this._settings.bind('api-key', key, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(key);
        const prompt = new Adw.EntryRow({title: _('Naming prompt')});
        this._settings.bind('prompt', prompt, 'text', Gio.SettingsBindFlags.DEFAULT);
        group.add(prompt);
        const classes = new Adw.SwitchRow({title: _('Include WM classes'), subtitle: _('Application metadata such as org.gnome.Terminal.')});
        this._settings.bind('include-wm-classes', classes, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(classes);
        const titles = new Adw.SwitchRow({title: _('Include window titles'), subtitle: _('Visible title text can contain sensitive information.')});
        this._settings.bind('include-window-titles', titles, 'active', Gio.SettingsBindFlags.DEFAULT);
        group.add(titles);
        this._aiStatus = new Adw.ActionRow({title: '', visible: false});
        group.add(this._aiStatus);
        group.add(new Adw.ActionRow({
            title: _('Environment key fallback'),
            subtitle: _('Uses OPENAI_API_KEY, DEEPSEEK_API_KEY, or OPENROUTER_API_KEY when the setting is empty.'),
        }));
    }

    _showAiStatus(message, error = false) {
        if (!this._aiStatus)
            return;
        this._aiStatus.title = message;
        this._aiStatus.visible = true;
        this._aiStatus.remove_css_class('error');
        if (error)
            this._aiStatus.add_css_class('error');
    }

    _generateForRow(index, row, count) {
        if (row._workspaceTitlesAiBusy || isWorkspaceLocked(this._settings, index))
            return;
        row._workspaceTitlesAiBusy = true;
        row._workspaceTitlesAiButton?.set_sensitive(false);
        this._showAiStatus(_('Generating…'));
        generateWorkspaceName(this._settings, {workspaceIndex: index, windows: []}, (error, name) => {
            row._workspaceTitlesAiBusy = false;
            if (error || !name) {
                this._syncNameRow(index, row);
                this._showAiStatus(_('AI failed; the existing name was kept.'), true);
                return;
            }
            if (isWorkspaceLocked(this._settings, index)) {
                this._syncNameRow(index, row);
                this._showAiStatus(_('Workspace is locked; the generated name was discarded.'), true);
                return;
            }
            if (this._workspaceSettings)
                setWorkspaceName(this._workspaceSettings, index, name, count, {lock: false}, _);
            row._workspaceTitlesUpdating = true;
            row.set_text(name);
            row._workspaceTitlesUpdating = false;
            this._syncNameRow(index, row);
            this._showAiStatus(_('Generated: %s').replace('%s', name));
        });
    }
}
